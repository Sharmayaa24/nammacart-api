import { Role, User } from '@prisma/client';
import { prisma } from '../../config/database';
import { env } from '../../config/env';
import { ApiError } from '../../utils/ApiError';
import { hashPassword, verifyPassword } from '../../utils/password';
import { slugify } from '../../utils/slugify';
import { generateReferralCode, generateRefreshToken, hashToken, signAccessToken } from '../../utils/tokens';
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

async function issueTokens(user: User, meta?: { userAgent?: string; ip?: string }) {
  const accessToken = signAccessToken({ sub: user.id, role: user.role, email: user.email });
  const refreshToken = generateRefreshToken();
  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(refreshToken),
      userAgent: meta?.userAgent,
      ipAddress: meta?.ip,
      expiresAt: new Date(Date.now() + env.JWT_REFRESH_EXPIRES_DAYS * 86_400_000),
    },
  });
  return { accessToken, refreshToken };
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

/** How long a just-rotated refresh token may still mint access tokens (parallel requests during silent refresh). */
const ROTATION_GRACE_MS = 15_000;

/**
 * Rotates a refresh token and issues a fresh token pair.
 * With `allowGrace`, a token rotated in the last few seconds still yields a new access token
 * (but no new refresh token). This covers several browser requests refreshing at the same moment.
 */
export async function refresh(
  refreshToken: string,
  opts: { allowGrace?: boolean; meta?: { userAgent?: string; ip?: string } } = {},
): Promise<{ user: ReturnType<typeof publicUser>; accessToken: string; refreshToken?: string }> {
  const record = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashToken(refreshToken) },
    include: { user: true },
  });
  const now = Date.now();
  if (!record || record.expiresAt.getTime() < now) throw ApiError.unauthorized('Invalid refresh token');
  if (record.user.status !== 'ACTIVE') throw ApiError.forbidden('Account is not active');

  if (record.revokedAt) {
    const recentlyRotated = opts.allowGrace && now - record.revokedAt.getTime() < ROTATION_GRACE_MS;
    if (!recentlyRotated) throw ApiError.unauthorized('Invalid refresh token');
    const accessToken = signAccessToken({ sub: record.user.id, role: record.user.role, email: record.user.email });
    return { user: publicUser(record.user), accessToken };
  }

  // rotate (only one concurrent caller wins the update)
  const rotated = await prisma.refreshToken.updateMany({
    where: { id: record.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (rotated.count === 0 && !opts.allowGrace) throw ApiError.unauthorized('Invalid refresh token');
  if (rotated.count === 0) {
    const accessToken = signAccessToken({ sub: record.user.id, role: record.user.role, email: record.user.email });
    return { user: publicUser(record.user), accessToken };
  }
  return { user: publicUser(record.user), ...(await issueTokens(record.user, opts.meta)) };
}

export async function logout(refreshToken: string) {
  await prisma.refreshToken.updateMany({
    where: { tokenHash: hashToken(refreshToken), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function me(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { shops: { select: { id: true, name: true, slug: true, status: true, type: true } } },
  });
  if (!user) throw ApiError.notFound('User not found');
  return { ...publicUser(user), shops: user.shops };
}
