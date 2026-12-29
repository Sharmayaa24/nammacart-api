import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(5000),
  DATABASE_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  // Short-lived access token: clients refresh it proactively before it expires
  JWT_ACCESS_EXPIRES_IN: z.string().default('30s'),
  // Absolute lifetime of one refresh token (each refresh rotates it and issues a new one)
  JWT_REFRESH_EXPIRES_DAYS: z.coerce.number().default(30),
  // Inactivity logout: if no refresh happens for this long, the session ends and the user must log in again
  REFRESH_IDLE_MINUTES: z.coerce.number().positive().default(30),
  // true = API also renews expired access tokens on ordinary requests. false = clients must call POST /auth/refresh
  AUTH_SILENT_REFRESH: z.enum(['true', 'false']).default('false'),
  CORS_ORIGINS: z.string().default('http://localhost:3000,http://localhost:5173'),
  // Auth cookies (JWT access + refresh tokens are set as httpOnly cookies by the API)
  COOKIE_DOMAIN: z.string().optional(), // e.g. ".nammacart.com" so the API and site subdomains share cookies
  COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  COOKIE_SECURE: z.enum(['true', 'false']).optional(), // defaults to true in production
  // Also return tokens in JSON bodies (for mobile apps / legacy clients). Browsers should rely on cookies.
  AUTH_TOKENS_IN_BODY: z.enum(['true', 'false']).default('true'),
  REDIS_URL: z.string().optional(),
  ELASTICSEARCH_URL: z.string().optional(),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('❌ Invalid environment variables:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = {
  ...parsed.data,
  corsOrigins: parsed.data.CORS_ORIGINS.split(',').map((o) => o.trim()),
  isProd: parsed.data.NODE_ENV === 'production',
  cookieSecure: parsed.data.COOKIE_SECURE ? parsed.data.COOKIE_SECURE === 'true' : parsed.data.NODE_ENV === 'production',
  authTokensInBody: parsed.data.AUTH_TOKENS_IN_BODY === 'true',
  authSilentRefresh: parsed.data.AUTH_SILENT_REFRESH === 'true',
  refreshIdleMs: parsed.data.REFRESH_IDLE_MINUTES * 60_000,
};
