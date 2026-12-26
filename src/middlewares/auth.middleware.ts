import { NextFunction, Request, Response } from 'express';
import { Role } from '@prisma/client';
import { env } from '../config/env';
import { ApiError } from '../utils/ApiError';
import { readAccessCookie, readRefreshCookie, setAuthCookies } from '../utils/authCookies';
import { verifyAccessToken } from '../utils/tokens';
import { refresh as refreshSession } from '../modules/auth/auth.service';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF guard for cookie-authenticated requests: browsers attach cookies automatically, so a
 * state-changing request must come from one of our own front-ends (CORS_ORIGINS).
 */
function assertTrustedOrigin(req: Request) {
  if (SAFE_METHODS.has(req.method)) return;
  const origin = req.headers.origin ?? (req.headers.referer ? safeOrigin(req.headers.referer) : undefined);
  if (!origin || !env.corsOrigins.includes(origin)) {
    throw ApiError.forbidden('Request origin not allowed');
  }
}

function safeOrigin(url: string) {
  try { return new URL(url).origin; } catch { return undefined; }
}

const meta = (req: Request) => ({ userAgent: req.headers['user-agent'], ip: req.ip });

/**
 * Resolves the current user from:
 *   1. an `Authorization: Bearer` header (mobile apps, scripts), else
 *   2. the httpOnly `nc_access` cookie set by the API at login.
 * If the access token is missing or expired but a valid `nc_refresh` cookie exists, the session is
 * refreshed silently: new cookies are set on this response, so the client never handles tokens.
 * Returns null when there is no usable session.
 */
async function resolveUser(req: Request, res: Response) {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    try {
      const p = verifyAccessToken(header.slice(7));
      return { id: p.sub, role: p.role, email: p.email };
    } catch {
      throw ApiError.unauthorized('Invalid or expired token');
    }
  }

  const cookieToken = readAccessCookie(req);
  if (cookieToken) {
    try {
      const p = verifyAccessToken(cookieToken);
      assertTrustedOrigin(req);
      return { id: p.sub, role: p.role, email: p.email };
    } catch (e) {
      if (e instanceof ApiError) throw e; // origin rejection
      // expired/invalid → fall through to silent refresh
    }
  }

  const refreshToken = readRefreshCookie(req);
  if (refreshToken) {
    assertTrustedOrigin(req);
    const session = await refreshSession(refreshToken, { allowGrace: true, meta: meta(req) });
    setAuthCookies(res, { accessToken: session.accessToken, refreshToken: session.refreshToken ?? refreshToken });
    return { id: session.user.id, role: session.user.role as Role, email: session.user.email };
  }

  return null;
}

/** Requires a signed-in user (cookie session or Bearer token). */
export const authenticate = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = await resolveUser(req, res);
    if (!user) return next(ApiError.unauthorized('Please log in to continue'));
    req.user = user;
    next();
  } catch (e) {
    next(e instanceof ApiError ? e : ApiError.unauthorized('Session expired, please log in again'));
  }
};

/** Attaches the user when a session exists, but lets anonymous requests through. */
export const optionalAuth = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = await resolveUser(req, res);
    if (user) req.user = user;
  } catch {
    /* treat as anonymous */
  }
  next();
};

/** Restricts a route to the given roles. Use after `authenticate`. */
export const authorize =
  (...roles: Role[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(ApiError.unauthorized());
    if (!roles.includes(req.user.role)) return next(ApiError.forbidden('You do not have access to this resource'));
    next();
  };
