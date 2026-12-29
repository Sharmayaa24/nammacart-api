import { Request, Response } from 'express';
import { ApiError } from '../../utils/ApiError';
import { bodyTokens, clearAuthCookies, readRefreshCookie, setAuthCookies } from '../../utils/authCookies';
import { created, ok } from '../../utils/response';
import * as authService from './auth.service';

const meta = (req: Request) => ({ userAgent: req.headers['user-agent'], ip: req.ip });

/** The refresh token comes from the httpOnly cookie, or from the body for non-browser clients. */
const refreshTokenOf = (req: Request): string | undefined => req.body?.refreshToken || readRefreshCookie(req);

export const registerBuyer = async (req: Request, res: Response) => {
  const result = await authService.registerBuyer(req.body);
  setAuthCookies(res, result);
  created(res, { ...bodyTokens(result), session: authService.sessionTiming() }, 'Registered successfully');
};

export const registerSeller = async (req: Request, res: Response) =>
  created(res, await authService.registerSeller(req.body), 'Seller registration submitted');

export const login = async (req: Request, res: Response) => {
  const result = await authService.login(req.body.email, req.body.password, meta(req));
  setAuthCookies(res, result);
  ok(res, { ...bodyTokens(result), session: authService.sessionTiming() }, 'Logged in');
};

export const refresh = async (req: Request, res: Response) => {
  const token = refreshTokenOf(req);
  if (!token) throw ApiError.unauthorized('No session to refresh');
  try {
    const result = await authService.refresh(token, { meta: meta(req) });
    setAuthCookies(res, { accessToken: result.accessToken, refreshToken: result.refreshToken ?? token });
    ok(res, { ...bodyTokens(result), session: authService.sessionTiming() }, 'Session refreshed');
  } catch (e) {
    clearAuthCookies(res);
    throw e;
  }
};

export const logout = async (req: Request, res: Response) => {
  const token = refreshTokenOf(req);
  if (token) await authService.logout(token);
  clearAuthCookies(res);
  ok(res, null, 'Logged out');
};

export const me = async (req: Request, res: Response) => ok(res, await authService.me(req.user!.id));

/**
 * Single endpoint the front-ends call to validate the session (e.g. on page load).
 * Never 401s: returns `{ authenticated: false }` when logged out, so the UI can pick the guest menu.
 * `session.accessExpiresAt` tells the client when to call POST /auth/refresh next.
 */
export const session = async (req: Request, res: Response) => {
  if (!req.user) return ok(res, { authenticated: false, user: null, session: null });
  ok(res, { authenticated: true, user: await authService.me(req.user.id), session: authService.sessionTiming(req.accessExpiresAt) });
};
