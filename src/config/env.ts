import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(5000),
  DATABASE_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_DAYS: z.coerce.number().default(30),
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
};
