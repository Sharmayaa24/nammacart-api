import { Role } from '@prisma/client';

declare global {
  namespace Express {
    interface Request {
      user?: { id: string; role: Role; email: string };
      /** when the access token used for this request expires (ms since epoch) */
      accessExpiresAt?: number;
    }
  }
}

export {};
