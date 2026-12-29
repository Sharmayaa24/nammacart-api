import { ChatSide, ConversationType, Prisma, Role } from '@prisma/client';
import { prisma } from '../../config/database';
import { notify } from '../../lib/notify';
import { sellerShopIds } from '../../lib/shopAccess';
import { EVENTS, emitTo, isOnline, rooms } from '../../realtime/io';
import { ApiError } from '../../utils/ApiError';

export interface Viewer { id: string; role: Role }

const conversationInclude = {
  shop: { select: { id: true, name: true, slug: true, logoUrl: true, ownerId: true, city: true, owner: { select: { id: true, name: true } } } },
  buyer: { select: { id: true, name: true, avatarUrl: true } },
} satisfies Prisma.ConversationInclude;

type ConversationRow = Prisma.ConversationGetPayload<{ include: typeof conversationInclude }>;

/** The viewer's side in a conversation, or null when they are not part of it. */
export function sideOf(viewer: Viewer, c: { type: ConversationType; buyerId: string | null; shop: { ownerId: string } }): ChatSide | null {
  if (c.type === 'ADMIN_SHOP' && viewer.role === 'SUPER_ADMIN') return 'ADMIN';
  if (viewer.id === c.shop.ownerId) return 'SHOP';
  if (c.type === 'SHOP_BUYER' && viewer.id === c.buyerId) return 'BUYER';
  return null;
}

/** Each viewer role always reads from one column: the shop side, or the other side (admin team / buyer). */
const readColumn = (role: Role) => (role === 'SELLER' ? 'shopReadAt' : 'peerReadAt');
const mySideFor = (role: Role): ChatSide => (role === 'SELLER' ? 'SHOP' : role === 'SUPER_ADMIN' ? 'ADMIN' : 'BUYER');

/** Rooms that should hear about activity in a conversation. */
function participantRooms(c: { type: ConversationType; buyerId: string | null; shop: { ownerId: string } }) {
  const list = [rooms.user(c.shop.ownerId)];
  if (c.type === 'ADMIN_SHOP') list.push(rooms.admins);
  else if (c.buyerId) list.push(rooms.user(c.buyerId));
  return list;
}

/** Conversations the viewer can see. */
async function visibleWhere(viewer: Viewer, type?: ConversationType): Promise<Prisma.ConversationWhereInput> {
  if (viewer.role === 'SUPER_ADMIN') return { type: 'ADMIN_SHOP' };
  if (viewer.role === 'SELLER') return { shopId: { in: await sellerShopIds(viewer.id) }, ...(type && { type }) };
  return { type: 'SHOP_BUYER', buyerId: viewer.id };
}

async function unreadCounts(viewer: Viewer, ids: string[]) {
  if (!ids.length) return new Map<string, number>();
  const col = Prisma.raw(`c."${readColumn(viewer.role)}"`);
  const side = mySideFor(viewer.role);
  const rows = await prisma.$queryRaw<{ id: string; n: bigint }[]>`
    SELECT m."conversationId" AS id, COUNT(*) AS n
    FROM chat_messages m JOIN conversations c ON c.id = m."conversationId"
    WHERE m."conversationId" = ANY(${ids}::uuid[])
      AND m.side <> ${side}::"ChatSide"
      AND m."createdAt" > COALESCE(${col}, 'epoch'::timestamp)
    GROUP BY 1`;
  return new Map(rows.map((r) => [r.id, Number(r.n)]));
}

/** What the viewer sees for a conversation: who is on the other side, and unread count. */
function present(viewer: Viewer, c: ConversationRow, unread = 0) {
  const side = sideOf(viewer, c)!;
  const peer =
    side === 'BUYER' ? { kind: 'SHOP' as const, id: c.shop.id, name: c.shop.name, imageUrl: c.shop.logoUrl, subtitle: c.shop.city, slug: c.shop.slug }
      : side === 'ADMIN' ? { kind: 'SHOP' as const, id: c.shop.id, name: c.shop.name, imageUrl: c.shop.logoUrl, subtitle: c.shop.owner.name, slug: c.shop.slug }
        : c.type === 'ADMIN_SHOP' ? { kind: 'ADMIN' as const, id: 'nammacart', name: 'NammaCart team', imageUrl: null, subtitle: 'Platform support', slug: null }
          : { kind: 'BUYER' as const, id: c.buyer!.id, name: c.buyer!.name, imageUrl: c.buyer!.avatarUrl, subtitle: 'Customer', slug: null };
  return {
    id: c.id, type: c.type, side, peer, orderId: c.orderId,
    shop: { id: c.shop.id, name: c.shop.name, slug: c.shop.slug },
    lastMessageAt: c.lastMessageAt, lastMessagePreview: c.lastMessagePreview, lastMessageSide: c.lastMessageSide,
    // the other side's read marker, for "seen" ticks on my messages
    peerReadAt: side === 'SHOP' ? c.peerReadAt : c.shopReadAt,
    unread,
  };
}

export type ConversationView = ReturnType<typeof present>;

export async function listConversations(viewer: Viewer, opts: { type?: ConversationType; q?: string }) {
  const where: Prisma.ConversationWhereInput = {
    ...(await visibleWhere(viewer, opts.type)),
    ...(opts.q && {
      OR: [
        { shop: { name: { contains: opts.q, mode: 'insensitive' } } },
        { buyer: { name: { contains: opts.q, mode: 'insensitive' } } },
        { lastMessagePreview: { contains: opts.q, mode: 'insensitive' } },
      ],
    }),
  };
  const rows = await prisma.conversation.findMany({ where, include: conversationInclude, orderBy: { lastMessageAt: 'desc' }, take: 100 });
  const counts = await unreadCounts(viewer, rows.map((r) => r.id));
  return rows.map((r) => present(viewer, r, counts.get(r.id) ?? 0));
}

export async function unreadTotal(viewer: Viewer) {
  const rows = await prisma.conversation.findMany({ where: await visibleWhere(viewer), select: { id: true, type: true } });
  const counts = await unreadCounts(viewer, rows.map((r) => r.id));
  const byType: Record<ConversationType, number> = { ADMIN_SHOP: 0, SHOP_BUYER: 0 };
  for (const r of rows) byType[r.type] += counts.get(r.id) ?? 0;
  return { total: byType.ADMIN_SHOP + byType.SHOP_BUYER, byType };
}

export async function loadConversation(viewer: Viewer, id: string) {
  const c = await prisma.conversation.findUnique({ where: { id }, include: conversationInclude });
  // 404 rather than 403 so ids of other people's chats are not confirmed
  if (!c || !sideOf(viewer, c)) throw ApiError.notFound('Conversation not found');
  return c;
}

export async function getConversation(viewer: Viewer, id: string) {
  const c = await loadConversation(viewer, id);
  return present(viewer, c, (await unreadCounts(viewer, [c.id])).get(c.id) ?? 0);
}

/**
 * Finds or creates the one thread for a pair.
 * - Buyer:  { shopId } or { orderId } → chat with that shop
 * - Seller: { withAdmin: true, shopId? } → chat with the NammaCart team; { orderId } → chat with that order's buyer
 * - Admin:  { shopId } → chat with that shop
 */
export async function startConversation(viewer: Viewer, input: { shopId?: string; orderId?: string; withAdmin?: boolean }) {
  let type: ConversationType;
  let shopId: string;
  let buyerId: string | null = null;
  let orderId: string | null = null;

  if (input.orderId) {
    const order = await prisma.order.findUnique({ where: { id: input.orderId }, select: { id: true, buyerId: true, shopId: true, shop: { select: { ownerId: true } } } });
    if (!order) throw ApiError.notFound('Order not found');
    orderId = order.id;
    shopId = order.shopId;
    if (viewer.role === 'BUYER' && order.buyerId === viewer.id) { type = 'SHOP_BUYER'; buyerId = viewer.id; }
    else if (viewer.role === 'SELLER' && order.shop.ownerId === viewer.id) { type = 'SHOP_BUYER'; buyerId = order.buyerId; }
    else throw ApiError.notFound('Order not found');
  } else if (viewer.role === 'BUYER') {
    if (!input.shopId) throw ApiError.badRequest('Choose a shop to chat with');
    const shop = await prisma.shop.findUnique({ where: { id: input.shopId }, select: { id: true, status: true } });
    if (!shop || shop.status !== 'APPROVED') throw ApiError.notFound('Shop not found');
    type = 'SHOP_BUYER'; shopId = shop.id; buyerId = viewer.id;
  } else if (viewer.role === 'SELLER') {
    if (!input.withAdmin) throw ApiError.badRequest('Sellers can start a chat with the NammaCart team, or with a customer from an order');
    const ids = await sellerShopIds(viewer.id);
    shopId = input.shopId ?? ids[0]!;
    if (!shopId || !ids.includes(shopId)) throw ApiError.forbidden('No shop found for this seller');
    type = 'ADMIN_SHOP';
  } else {
    if (!input.shopId) throw ApiError.badRequest('Choose a shop to chat with');
    const shop = await prisma.shop.findUnique({ where: { id: input.shopId }, select: { id: true } });
    if (!shop) throw ApiError.notFound('Shop not found');
    type = 'ADMIN_SHOP'; shopId = shop.id;
  }

  const key = type === 'ADMIN_SHOP' ? `ADMIN_SHOP:${shopId}` : `SHOP_BUYER:${shopId}:${buyerId}`;
  const c = await prisma.conversation.upsert({
    where: { key },
    create: { key, type, shopId, buyerId, orderId },
    update: orderId ? { orderId } : {},
    include: conversationInclude,
  });
  return present(viewer, c, (await unreadCounts(viewer, [c.id])).get(c.id) ?? 0);
}

export async function listMessages(viewer: Viewer, id: string, opts: { before?: Date; limit: number }) {
  await loadConversation(viewer, id);
  const rows = await prisma.chatMessage.findMany({
    where: { conversationId: id, ...(opts.before && { createdAt: { lt: opts.before } }) },
    orderBy: { createdAt: 'desc' },
    take: opts.limit + 1,
    include: { sender: { select: { id: true, name: true } } },
  });
  const hasMore = rows.length > opts.limit;
  return { items: rows.slice(0, opts.limit).reverse(), hasMore };
}

const preview = (body: string) => (body.length > 180 ? `${body.slice(0, 177)}…` : body);

export async function sendMessage(viewer: Viewer & { name?: string }, id: string, body: string) {
  const c = await loadConversation(viewer, id);
  const side = sideOf(viewer, c)!;
  const text = body.trim();
  if (!text) throw ApiError.badRequest('Message cannot be empty');
  const now = new Date();

  const [message] = await prisma.$transaction([
    prisma.chatMessage.create({ data: { conversationId: c.id, senderId: viewer.id, side, body: text, createdAt: now }, include: { sender: { select: { id: true, name: true } } } }),
    prisma.conversation.update({
      where: { id: c.id },
      // sending a message means you have read everything before it
      data: { lastMessageAt: now, lastMessagePreview: preview(text), lastMessageSide: side, ...(side === 'SHOP' ? { shopReadAt: now } : { peerReadAt: now }) },
    }),
  ]);

  emitTo(participantRooms(c), EVENTS.chatMessage, { conversationId: c.id, type: c.type, shopName: c.shop.name, message, preview: preview(text) });
  void notifyOfflineRecipients(c, side, message.sender.name, text);
  return message;
}

/**
 * Online users get the message live; offline ones get one in-app notification per thread
 * (not one per message) so they find it on their next visit.
 */
async function notifyOfflineRecipients(c: ConversationRow, from: ChatSide, senderName: string, text: string) {
  const recipients: { userId: string; title: string }[] = [];
  if (from !== 'SHOP') recipients.push({ userId: c.shop.ownerId, title: from === 'ADMIN' ? 'New message from NammaCart' : `New message from ${senderName}` });
  if (from !== 'BUYER' && c.type === 'SHOP_BUYER' && c.buyerId) recipients.push({ userId: c.buyerId, title: `New message from ${c.shop.name}` });
  if (from !== 'ADMIN' && c.type === 'ADMIN_SHOP') {
    const admins = await prisma.user.findMany({ where: { role: 'SUPER_ADMIN', status: 'ACTIVE' }, select: { id: true } });
    admins.forEach((a) => recipients.push({ userId: a.id, title: `New message from ${c.shop.name}` }));
  }
  for (const r of recipients) {
    if (await isOnline(r.userId)) continue;
    const pending = await prisma.notification.findFirst({
      where: { userId: r.userId, type: 'CHAT', readAt: null, data: { path: ['conversationId'], equals: c.id } },
      select: { id: true },
    });
    if (!pending) await notify(r.userId, 'CHAT', r.title, preview(text), { conversationId: c.id });
  }
}

export async function markRead(viewer: Viewer, id: string) {
  const c = await loadConversation(viewer, id);
  const side = sideOf(viewer, c)!;
  const readAt = new Date();
  await prisma.conversation.update({ where: { id: c.id }, data: side === 'SHOP' ? { shopReadAt: readAt } : { peerReadAt: readAt } });
  await prisma.notification.updateMany({
    where: { userId: viewer.id, type: 'CHAT', readAt: null, data: { path: ['conversationId'], equals: c.id } },
    data: { readAt },
  });
  emitTo(participantRooms(c), EVENTS.chatRead, { conversationId: c.id, side, readAt });
  return { readAt };
}

/* ---------- typing indicator (socket only) ---------- */

const accessCache = new Map<string, { at: number; c: { type: ConversationType; buyerId: string | null; shop: { ownerId: string } } }>();

export async function relayTyping(viewer: Viewer & { name: string }, conversationId: string, emitFromSocket: (roomNames: string[], payload: unknown) => void) {
  let entry = accessCache.get(conversationId);
  if (!entry || Date.now() - entry.at > 60_000) {
    const c = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { type: true, buyerId: true, shop: { select: { ownerId: true } } } });
    if (!c) return;
    entry = { at: Date.now(), c };
    accessCache.set(conversationId, entry);
    if (accessCache.size > 5_000) accessCache.delete(accessCache.keys().next().value!);
  }
  const side = sideOf(viewer, entry.c);
  if (!side) return;
  emitFromSocket(participantRooms(entry.c), { conversationId, side, name: side === 'ADMIN' ? 'NammaCart team' : viewer.name });
}
