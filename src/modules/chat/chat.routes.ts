import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { authenticate } from '../../middlewares/auth.middleware';
import { validate } from '../../middlewares/validate.middleware';
import { param, q } from '../../lib/http';
import { asyncHandler } from '../../utils/asyncHandler';
import { created, ok } from '../../utils/response';
import { ApiError } from '../../utils/ApiError';
import { EVENTS, onClientEvent } from '../../realtime/io';
import * as chat from './chat.service';

const router = Router();
router.use(authenticate);

// per user, not per IP: a whole office can share one IP
const sendLimiter = rateLimit({
  windowMs: 60_000, limit: 40, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `chat:${req.user!.id}`,
  message: { success: false, message: 'You are sending messages too quickly. Please wait a moment.' },
});

const typeParam = (v?: string) => (v === 'ADMIN_SHOP' || v === 'SHOP_BUYER' ? v : undefined);

router.get('/conversations', asyncHandler(async (req, res) =>
  ok(res, await chat.listConversations(req.user!, { type: typeParam(q(req, 'type')), q: q(req, 'q')?.trim() || undefined }))));

router.get('/unread', asyncHandler(async (req, res) => ok(res, await chat.unreadTotal(req.user!))));

router.post('/conversations', validate(z.object({
  shopId: z.string().uuid().optional(),
  orderId: z.string().uuid().optional(),
  withAdmin: z.boolean().optional(),
  message: z.string().trim().min(1).max(2000).optional(),
})), asyncHandler(async (req, res) => {
  const conversation = await chat.startConversation(req.user!, req.body);
  if (req.body.message) await chat.sendMessage(req.user!, conversation.id, req.body.message);
  created(res, req.body.message ? await chat.getConversation(req.user!, conversation.id) : conversation, 'Conversation ready');
}));

router.get('/conversations/:id', asyncHandler(async (req, res) => ok(res, await chat.getConversation(req.user!, param(req, 'id')))));

router.get('/conversations/:id/messages', asyncHandler(async (req, res) => {
  const before = q(req, 'before');
  const beforeDate = before ? new Date(before) : undefined;
  if (beforeDate && Number.isNaN(beforeDate.getTime())) throw ApiError.badRequest('Invalid "before" date');
  const limit = Math.min(Math.max(Number(q(req, 'limit') ?? 30) || 30, 1), 100);
  ok(res, await chat.listMessages(req.user!, param(req, 'id'), { before: beforeDate, limit }));
}));

router.post('/conversations/:id/messages', sendLimiter, validate(z.object({ body: z.string().trim().min(1).max(2000) })), asyncHandler(async (req, res) =>
  created(res, await chat.sendMessage(req.user!, param(req, 'id'), req.body.body), 'Message sent')));

router.post('/conversations/:id/read', asyncHandler(async (req, res) => ok(res, await chat.markRead(req.user!, param(req, 'id')))));

// typing indicator: relayed over the socket only, never stored
onClientEvent(EVENTS.chatTyping, async (socket, payload) => {
  const id = (payload as { conversationId?: unknown })?.conversationId;
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return;
  const now = Date.now();
  const last = (socket.data as { lastTypingAt?: number }).lastTypingAt ?? 0;
  if (now - last < 1_500) return; // throttle per socket
  (socket.data as { lastTypingAt?: number }).lastTypingAt = now;
  await chat.relayTyping(socket.data.user, id, (roomNames, data) => socket.to(roomNames).emit(EVENTS.chatTyping, data));
});

export default router;
