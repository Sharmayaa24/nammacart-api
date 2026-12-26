import { Response } from 'express';

export const ok = <T>(res: Response, data: T, message = 'OK', status = 200) =>
  res.status(status).json({ success: true, message, data });

export const created = <T>(res: Response, data: T, message = 'Created') => ok(res, data, message, 201);
