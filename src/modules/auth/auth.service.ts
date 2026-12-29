import { Role, User } from '@prisma/client';
import { prisma } from '../../config/database';
import { notifyAdmins } from '../../lib/notify';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { ApiError } from '../../utils/ApiError';
import { hashPassword, verifyPassword } from '../../utils/password';
import { slugify } from '../../utils/slugify';
import { generateReferralCode, generateRefreshToken, hashToken, signAccessToken } from '../../utils/tokens';
import { durationMs } from '../../utils/authCookies';
import { endSocketSession } from '../../realtime/io';
import { RegisterBuyerInput, RegisterSellerInput } from './auth.validation';

const REFERRAL_SIGNUP_POINTS = 50;

export const publicUser = (u: User) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  phone: u.phone,
  role: u.role,
  status: u.status,
  avatarUrl: u.avatarUrl,
  preferredLanguage: u.preferredLanguage,
  referralCode: u.referralCode,
});

async function issueTokens(user: User, meta?: { userAgent?: string; ip?: string }, familyId?: string) {
  const accessToken = signAccessToken({ sub: user.id, role: user.role, email: user.email });
  const refreshToken = generateRefreshToken();
  const record = await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(refreshToken),
      ...(familyId && { familyId }), // a rotation stays in the same login session
      userAgent: meta?.userAgent,
      ipAddress: meta?.ip,
      expiresAt: new Date(Date.now() + env.JWT_REFRESH_EXPIRES_DAYS * 86_400_000),
    },
    select: { familyId: true },
  });
  return { accessToken, refreshToken, familyId: record.familyId };
}

/** Timing the clients need to schedule the next refresh (the cookies are httpOnly, so they can't read them). */
export function sessionTiming(accessExpiresAt = Date.now() + durationMs(env.JWT_ACCESS_EXPIRES_IN)) {
  return { accessExpiresAt, idleTimeoutMs: env.refreshIdleMs };
}

async function createUser(input: RegisterBuyerInput, role: Role) {
  const exists = await prisma.user.findFirst({
    where: { OR: [{ email: input.email }, ...(input.phone ? [{ phone: input.phone }] : [])] },
  });
  if (exists) throw ApiError.conflict('Email or phone already registered');

  const referrer = input.referralCode
    ? await prisma.user.findUnique({ where: { referralCode: input.referralCode } })
    : null;

  return { referrer, passwordHash: await hashPassword(input.password) };
}

export async function registerBuyer(input: RegisterBuyerInput) {
  const { referrer, passwordHash } = await createUser(input, Role.BUYER);
  const user = await prisma.$transaction(async (tx) => {
    const u = await tx.user.create({
      data: {
        name: input.name,
        email: input.email,
        phone: input.phone,
        passwordHash,
        role: Role.BUYER,
        preferredLanguage: input.preferredLanguage ?? 'en',
        referralCode: generateReferralCode(input.name),
        referredById: referrer?.id,
        cart: { create: {} },
      },
    });
    if (referrer) {
      await tx.referralPoint.create({
        data: { userId: referrer.id, points: REFERRAL_SIGNUP_POINTS, reason: 'REFERRAL_SIGNUP', note: `Referred ${u.email}` },
      });
    }
    return u;
  });
  return { user: publicUser(user), ...(await issueTokens(user)) };
}

export async function registerSeller(input: RegisterSellerInput) {
  const { passwordHash } = await createUser(input, Role.SELLER);
  const baseSlug = slugify(input.shop.name);
  const slugTaken = await prisma.shop.findUnique({ where: { slug: baseSlug } });
  const slug = slugTaken ? `${baseSlug}-${Date.now().toString(36)}` : baseSlug;

  const user = await prisma.user.create({
    data: {
      name: input.name,
      email: input.email,
      phone: input.phone,
      passwordHash,
      role: Role.SELLER,
      status: 'PENDING', // activated once the super admin approves the shop
      referralCode: generateReferralCode(input.name),
      shops: {
        create: {
          name: input.shop.name,
          slug,
          type: input.shop.type,
          size: input.shop.size,
          phone: input.shop.phone,
          city: input.shop.city,
          gstNumber: input.shop.gstNumber,
          paymentMethods: { create: [{ method: 'COD' }, { method: 'UPI' }] },
        },
      },
    },
  });
  await notifyAdmins('SHOP', 'New shop awaiting approval', `${input.shop.name}${input.shop.city ? ` (${input.shop.city})` : ''} by ${input.name}`, { shopSlug: slug });
  return { user: publicUser(user), message: 'Seller account created. Awaiting admin approval.' };
}

export async function login(email: string, password: string, meta?: { userAgent?: string; ip?: string }) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    throw ApiError.unauthorized('Invalid email or password');
  }
  if (user.status === 'SUSPENDED' || user.status === 'DELETED') throw ApiError.forbidden('Account is disabled');
  if (user.status === 'PENDING') throw ApiError.forbidden('Account is awaiting approval');

  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  return { user: publicUser(user), ...(await issueTokens(user, meta)) };
}

/** How long a just-rotated refresh token may still mint access tokens (two tabs refreshing at the same moment). */
const ROTATION_GRACE_MS = 15_000;

/**
 * Ends a login session everywhere: deletes all of its refresh tokens (so neither the latest one nor a
 * just-rotated one inside the grace window can be used again) and closes its live sockets.
 */
export async function endSession(familyId: string, reason: 'logout' | 'reuse' | 'idle') {
  const { count } = await prisma.refreshToken.deleteMany({ where: { familyId } });
  if (reason === 'reuse') logger.warn({ familyId, tokens: count }, 'refresh token reuse detected — session ended');
  endSocketSession(familyId, reason);
}

/**
 * Exchanges a refresh token for a new access token and a new (rotated) refresh token.
 * Fails, so the client logs the user out, when the token is unknown or expired, when no refresh has
 * happened within REFRESH_IDLE_MINUTES (inactivity), or when an old rotated token is reused, which
 * signals a stolen token and ends the whole session.
 */
export async function refresh(
  refreshToken: string,
  opts: { meta?: { userAgent?: string; ip?: string } } = {},
): Promise<{ user: ReturnType<typeof publicUser>; accessToken: string; refreshToken?: string; familyId: string }> {
  const record = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashToken(refreshToken) },
    include: { user: true },
  });
  const now = Date.now();
  if (!record || record.expiresAt.getTime() < now) throw sessionExpired('Your session has expired. Please log in again.');
  if (record.user.status !== 'ACTIVE') throw ApiError.forbidden('Account is not active');

  if (record.revokedAt) {
    // a parallel request already rotated this token moments ago: hand out an access token only
    if (now - record.revokedAt.getTime() < ROTATION_GRACE_MS) {
      const accessToken = signAccessToken({ sub: record.user.id, role: record.user.role, email: record.user.email });
      return { user: publicUser(record.user), accessToken, familyId: record.familyId };
    }
    // an old token came back long after rotation: treat as theft and end the session on every device
    await endSession(record.familyId, 'reuse');
    throw sessionExpired('Your session has ended. Please log in again.');
  }

  // inactivity: every refresh issues a new token, so an old unrevoked one means nobody refreshed in time
  if (now - record.createdAt.getTime() > env.refreshIdleMs) {
    await endSession(record.familyId, 'idle');
    throw sessionExpired('You were logged out after a period of inactivity.');
  }

  // rotate (only one concurrent caller wins the update)
  const rotated = await prisma.refreshToken.updateMany({ where: { id: record.id, revokedAt: null }, data: { revokedAt: new Date() } });
  if (rotated.count === 0) {
    const accessToken = signAccessToken({ sub: record.user.id, role: record.user.role, email: record.user.email });
    return { user: publicUser(record.user), accessToken, familyId: record.familyId };
  }
  const tokens = await issueTokens(record.user, opts.meta, record.familyId);
  return { user: publicUser(record.user), ...tokens };
}

const sessionExpired = (message: string) => new ApiError(401, message, { code: 'SESSION_EXPIRED' });

/** Logout ends the whole login session (all rotated tokens of this family), not just the current token. */
export async function logout(refreshToken: string) {
  const record = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(refreshToken) }, select: { familyId: true } });
  if (record) await endSession(record.familyId, 'logout');
}

export async function me(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { shops: { select: { id: true, name: true, slug: true, status: true, type: true } } },
  });
  if (!user) throw ApiError.notFound('User not found');
  return { ...publicUser(user), shops: user.shops };
}
