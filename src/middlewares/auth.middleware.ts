import { NextFunction, Request, Response } from 'express';
import { Role } from '@prisma/client';
import { env } from '../config/env';
import { ApiError } from '../utils/ApiError';
import { clearAuthCookies, readAccessCookie, readRefreshCookie, setAuthCookies } from '../utils/authCookies';
import { verifyAccessToken } from '../utils/tokens';
import { refresh as refreshSession, sessionTiming } from '../modules/auth/auth.service';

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

/** 401 that tells the client to call POST /auth/refresh and retry. */
const tokenExpired = () => new ApiError(401, 'Access token expired', { code: 'TOKEN_EXPIRED' });

/**
 * Resolves the current user from:
 *   1. an `Authorization: Bearer` header (mobile apps, scripts), else
 *   2. the httpOnly `nc_access` cookie set by the API at login.
 * The access token lives 30 seconds. When it is missing or expired but an `nc_refresh` cookie exists:
 *   - `silentRefresh: true` (GET /auth/session on page load, or AUTH_SILENT_REFRESH=true) renews it here;
 *   - otherwise the request fails with TOKEN_EXPIRED and the client calls POST /auth/refresh itself.
 * Returns null when there is no session at all.
 */
async function resolveUser(req: Request, res: Response, { silentRefresh }: { silentRefresh: boolean }) {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    try {
      const p = verifyAccessToken(header.slice(7)) as ReturnType<typeof verifyAccessToken> & { exp?: number };
      req.accessExpiresAt = p.exp ? p.exp * 1000 : undefined;
      return { id: p.sub, role: p.role, email: p.email };
    } catch {
      throw tokenExpired();
    }
  }

  const cookieToken = readAccessCookie(req);
  if (cookieToken) {
    try {
      const p = verifyAccessToken(cookieToken) as ReturnType<typeof verifyAccessToken> & { exp?: number };
      assertTrustedOrigin(req);
      req.accessExpiresAt = p.exp ? p.exp * 1000 : undefined;
      return { id: p.sub, role: p.role, email: p.email };
    } catch (e) {
      if (e instanceof ApiError) throw e; // origin rejection
      // expired / invalid → refresh below
    }
  }

  const refreshToken = readRefreshCookie(req);
  if (refreshToken) {
    if (!silentRefresh) throw tokenExpired();
    assertTrustedOrigin(req);
    const session = await refreshSession(refreshToken, { meta: meta(req) });
    setAuthCookies(res, { accessToken: session.accessToken, refreshToken: session.refreshToken ?? refreshToken });
    req.accessExpiresAt = sessionTiming().accessExpiresAt;
    return { id: session.user.id, role: session.user.role as Role, email: session.user.email };
  }

  if (cookieToken) throw tokenExpired(); // access cookie present but no refresh cookie
  return null;
}

/** Requires a signed-in user with a valid access token (cookie or Bearer). */
export const authenticate = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = await resolveUser(req, res, { silentRefresh: env.authSilentRefresh });
    if (!user) return next(ApiError.unauthorized('Please log in to continue'));
    req.user = user;
    next();
  } catch (e) {
    next(e instanceof ApiError ? e : ApiError.unauthorized('Session expired, please log in again'));
  }
};

/** Attaches the user when a valid access token is present, but lets anonymous requests through. */
export const optionalAuth = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = await resolveUser(req, res, { silentRefresh: false });
    if (user) req.user = user;
  } catch {
    /* treat as anonymous */
  }
  next();
};

/**
 * For GET /auth/session (page load): restores the session from the refresh cookie when the access
 * token has already expired, which counts as a refresh. Never fails; a dead session is anonymous.
 */
export const sessionAuth = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = await resolveUser(req, res, { silentRefresh: true });
    if (user) req.user = user;
  } catch (e) {
    clearAuthCookies(res); // dead refresh token: drop the cookies so the browser stops sending them
    if (e instanceof ApiError && e.statusCode === 403 && e.message === 'Request origin not allowed') return next(e);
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
