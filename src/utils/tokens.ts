import crypto from 'crypto';
import jwt, { SignOptions } from 'jsonwebtoken';
import { Role } from '@prisma/client';
import { env } from '../config/env';

export interface AccessPayload { sub: string; role: Role; email: string }

export const signAccessToken = (payload: AccessPayload) =>
  jwt.sign(payload, env.JWT_ACCESS_SECRET, { expiresIn: env.JWT_ACCESS_EXPIRES_IN } as SignOptions);

export const verifyAccessToken = (token: string) => jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessPayload;

export const generateRefreshToken = () => crypto.randomBytes(48).toString('hex');
export const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

export const generateReferralCode = (name: string) =>
  (name.replace(/[^a-zA-Z]/g, '').slice(0, 4).toUpperCase() || 'NAMM') +
  crypto.randomBytes(3).toString('hex').toUpperCase();
