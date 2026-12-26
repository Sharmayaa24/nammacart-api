import { Request } from 'express';

/** Express 5 types params as string | string[]; routes here only use simple params. */
export const param = (req: Request, name: string) => String(req.params[name]);
export const q = (req: Request, name: string) => (typeof req.query[name] === 'string' ? (req.query[name] as string) : undefined);
export const money = (n: number) => Math.round(n * 100) / 100;
