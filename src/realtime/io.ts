import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { Role } from '@prisma/client';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { prisma } from '../config/database';
import { ACCESS_COOKIE, REFRESH_COOKIE } from '../utils/authCookies';
import { hashToken, verifyAccessToken } from '../utils/tokens';
import { EVENTS, rooms } from './events';

export interface SocketUser { id: string; role: Role; name: string }
type AppSocket = Socket & { data: { user: SocketUser } };

let io: Server | null = null;

/** How often an open socket re-checks that its login session is still alive. */
const SESSION_CHECK_MS = 60_000;

function readCookie(header: string | undefined, name: string) {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

/** Handlers for client → server events, registered by feature modules (e.g. chat typing). */
type Handler = (socket: AppSocket, payload: unknown) => void | Promise<void>;
const handlers = new Map<string, Handler>();
export const onClientEvent = (event: string, handler: Handler) => handlers.set(event, handler);

/**
 * Attaches Socket.IO to the HTTP server.
 *
 * Auth: the same httpOnly `nc_access` cookie the REST API uses (sent on the handshake because the
 * client connects with `withCredentials`), or `auth.token` for non-browser clients. Browsers must
 * come from a CORS_ORIGINS origin, which blocks cross-site WebSocket hijacking with the cookie.
 * Browser sockets are also tied to the login session (refresh-token family) from the `nc_refresh`
 * cookie: the socket stays open while that session is alive (the client keeps refreshing), and is
 * closed with a `session:ended` event on logout, token reuse or inactivity.
 *
 * Scaling: with several API instances, add @socket.io/redis-adapter so room emits reach every node.
 */
export function initRealtime(server: HttpServer) {
  io = new Server(server, {
    path: '/socket.io',
    cors: { origin: env.corsOrigins, credentials: true },
    serveClient: false,
  });

  io.use(async (socket, next) => {
    try {
      const origin = socket.handshake.headers.origin;
      const bearer = typeof socket.handshake.auth?.token === 'string' ? (socket.handshake.auth.token as string) : undefined;
      const cookie = readCookie(socket.handshake.headers.cookie, ACCESS_COOKIE);
      if (!bearer && (!origin || !env.corsOrigins.includes(origin))) return next(new Error('origin_not_allowed'));
      const token = bearer ?? cookie;
      if (!token) return next(new Error('unauthorized'));

      const payload = verifyAccessToken(token) as ReturnType<typeof verifyAccessToken> & { exp?: number };
      const user = await prisma.user.findUnique({ where: { id: payload.sub }, select: { id: true, role: true, name: true, status: true } });
      if (!user || user.status === 'SUSPENDED' || user.status === 'DELETED') return next(new Error('unauthorized'));

      socket.data.user = { id: user.id, role: user.role, name: user.name } satisfies SocketUser;
      if (!bearer) {
        const refresh = readCookie(socket.handshake.headers.cookie, REFRESH_COOKIE);
        const record = refresh ? await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(refresh) }, select: { familyId: true, userId: true } }) : null;
        if (!record || record.userId !== user.id) return next(new Error('unauthorized'));
        socket.data.familyId = record.familyId;
      } else if (payload.exp) {
        socket.data.expiresAt = payload.exp * 1000; // token clients: closed when their token expires
      }
      next();
    } catch {
      next(new Error('unauthorized'));
    }
  });

  io.on('connection', (raw) => {
    const socket = raw as AppSocket;
    const { user } = socket.data;
    const { familyId, expiresAt } = socket.data as { familyId?: string; expiresAt?: number };
    socket.join([rooms.user(user.id), rooms.role(user.role), ...(familyId ? [rooms.session(familyId)] : [])]);

    if (familyId) {
      // safety net besides endSocketSession(): close when the session died without an explicit end
      const timer = setInterval(async () => {
        const alive = await prisma.refreshToken.count({
          where: { familyId, revokedAt: null, expiresAt: { gt: new Date() }, createdAt: { gt: new Date(Date.now() - env.refreshIdleMs) } },
        });
        if (!alive) { socket.emit(EVENTS.sessionEnded, { reason: 'idle' }); socket.disconnect(true); }
      }, SESSION_CHECK_MS);
      socket.on('disconnect', () => clearInterval(timer));
    } else if (expiresAt) {
      const timer = setTimeout(() => socket.disconnect(true), Math.max(expiresAt - Date.now(), 1000));
      socket.on('disconnect', () => clearTimeout(timer));
    }

    for (const [event, handler] of handlers) {
      socket.on(event, (payload: unknown) => {
        Promise.resolve(handler(socket, payload)).catch((err) => logger.warn({ err, event }, 'socket handler failed'));
      });
    }
  });

  logger.info('⚡ Realtime (Socket.IO) ready on /socket.io');
  return io;
}

/** Emits to everyone in the given rooms. A no-op when realtime is not running (seed scripts, tests). */
export function emitTo(roomNames: string | string[], event: string, payload: unknown) {
  if (!io) return;
  io.to(roomNames).emit(event, payload);
}

export const emitToUser = (userId: string, event: string, payload: unknown) => emitTo(rooms.user(userId), event, payload);

/** Tells every tab of one login session that it is over, then closes their sockets. */
export function endSocketSession(familyId: string, reason: 'logout' | 'reuse' | 'idle') {
  if (!io) return;
  io.to(rooms.session(familyId)).emit(EVENTS.sessionEnded, { reason });
  io.in(rooms.session(familyId)).disconnectSockets(true);
}

/** True when the user has at least one open socket (any node, once a Redis adapter is added). */
export async function isOnline(userId: string) {
  if (!io) return false;
  return (await io.in(rooms.user(userId)).fetchSockets()).length > 0;
}

export { EVENTS, rooms };
export type { AppSocket };
