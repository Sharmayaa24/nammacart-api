import { CookieOptions, Request, Response } from 'express';
import { env } from '../config/env';

export const ACCESS_COOKIE = 'nc_access';
export const REFRESH_COOKIE = 'nc_refresh';

/** Parses JWT-style durations ("15m", "1h", "30s", "7d" or plain seconds) into milliseconds. */
export function durationMs(value: string): number {
  const m = /^(\d+)\s*([smhd]?)$/i.exec(value.trim());
  if (!m) return 15 * 60_000;
  const n = Number(m[1]);
  const unit = (m[2] || 's').toLowerCase();
  return n * { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[unit as 's' | 'm' | 'h' | 'd'];
}

const base = (): CookieOptions => ({
  httpOnly: true, // never readable from JavaScript
  secure: env.cookieSecure || env.COOKIE_SAMESITE === 'none', // SameSite=None requires Secure
  sameSite: env.COOKIE_SAMESITE,
  domain: env.COOKIE_DOMAIN || undefined,
  path: '/',
});

/** Stores both tokens in httpOnly cookies. The browser then sends them automatically. */
export function setAuthCookies(res: Response, tokens: { accessToken: string; refreshToken: string }) {
  res.cookie(ACCESS_COOKIE, tokens.accessToken, { ...base(), maxAge: durationMs(env.JWT_ACCESS_EXPIRES_IN) });
  res.cookie(REFRESH_COOKIE, tokens.refreshToken, { ...base(), maxAge: env.JWT_REFRESH_EXPIRES_DAYS * 86_400_000 });
}

export function clearAuthCookies(res: Response) {
  res.clearCookie(ACCESS_COOKIE, base());
  res.clearCookie(REFRESH_COOKIE, base());
}

export const readAccessCookie = (req: Request): string | undefined => req.cookies?.[ACCESS_COOKIE];
export const readRefreshCookie = (req: Request): string | undefined => req.cookies?.[REFRESH_COOKIE];

/**
 * Removes raw tokens from a JSON payload unless AUTH_TOKENS_IN_BODY=true.
 * Browsers never need them, because the cookies carry the session.
 */
export function bodyTokens<T extends { accessToken?: string; refreshToken?: string; familyId?: string }>(payload: T) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { familyId, ...withTokens } = payload; // internal session id, never sent to clients
  if (env.authTokensInBody) return withTokens;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { accessToken, refreshToken, ...rest } = withTokens;
  return rest;
}
