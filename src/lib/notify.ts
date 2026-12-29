import { Prisma, Role } from '@prisma/client';
import { prisma } from '../config/database';
import { logger } from '../config/logger';
import { EVENTS, emitTo, emitToUser, rooms } from '../realtime/io';

type Client = Prisma.TransactionClient | typeof prisma;

export type NotificationType =
  | 'ORDER' | 'OFFER' | 'GREETING' | 'SYSTEM' | 'SUPPORT' | 'RETURN' | 'SHOP' | 'REVIEW' | 'STOCK' | 'PAYMENT' | 'CHAT';

type Row = { id: string; userId: string };

/**
 * Pushes a created notification over Socket.IO.
 * Inside a transaction the row is invisible to other connections until commit, so we wait until
 * it can be read (and drop the push if the transaction rolled back), instead of announcing
 * something that never happened.
 */
function pushWhenCommitted(rows: Row[], inTransaction: boolean) {
  if (!rows.length) return;
  if (!inTransaction) {
    void prisma.notification.findMany({ where: { id: { in: rows.map((r) => r.id) } } })
      .then((list) => list.forEach((n) => emitToUser(n.userId, EVENTS.notificationNew, { notification: n })));
    return;
  }
  const delays = [30, 150, 600, 2_000, 5_000];
  const attempt = async (i: number) => {
    const list = await prisma.notification.findMany({ where: { id: { in: rows.map((r) => r.id) } } });
    if (list.length) return list.forEach((n) => emitToUser(n.userId, EVENTS.notificationNew, { notification: n }));
    if (i + 1 < delays.length) setTimeout(() => void attempt(i + 1), delays[i + 1]);
  };
  setTimeout(() => void attempt(0).catch((err) => logger.warn({ err }, 'notification push failed')), delays[0]);
}

/** In-app notification for one user, pushed live to their open tabs. Push / SMS / email would hang off this too. */
export async function notify(
  userId: string,
  type: NotificationType,
  title: string,
  body: string,
  data?: Prisma.InputJsonValue,
  client: Client = prisma,
) {
  const row = await client.notification.create({ data: { userId, type, title, body, data } });
  pushWhenCommitted([row], client !== prisma);
  return row;
}

/** Same notification for every active user with the given role (e.g. all super admins). */
export async function notifyRole(
  role: Role,
  type: NotificationType,
  title: string,
  body: string,
  data?: Prisma.InputJsonValue,
  client: Client = prisma,
) {
  const users = await client.user.findMany({ where: { role, status: 'ACTIVE' }, select: { id: true } });
  if (!users.length) return [];
  const rows = await client.notification.createManyAndReturn({
    data: users.map((u) => ({ userId: u.id, type, title, body, data })),
    select: { id: true, userId: true },
  });
  pushWhenCommitted(rows, client !== prisma);
  return rows;
}

export const notifyAdmins = (type: NotificationType, title: string, body: string, data?: Prisma.InputJsonValue, client: Client = prisma) =>
  notifyRole(Role.SUPER_ADMIN, type, title, body, data, client);

/** For bulk inserts that don't return rows (broadcasts): tell the affected clients to refetch. */
export const pushRefresh = (role?: Role, preview?: { title: string; body: string }) =>
  emitTo(role ? rooms.role(role) : [rooms.role(Role.BUYER), rooms.role(Role.SELLER), rooms.admins], EVENTS.notificationRefresh, { preview });
