import { Prisma, ShopStatus } from '@prisma/client';
import { prisma } from '../../config/database';
import { notify } from '../../lib/notify';
import { ApiError } from '../../utils/ApiError';
import { paged } from '../../utils/pagination';

export async function listPublic(opts: { skip: number; limit: number; page: number; city?: string; type?: string }) {
  const where: Prisma.ShopWhereInput = {
    status: 'APPROVED',
    ...(opts.city && { city: { equals: opts.city, mode: 'insensitive' } }),
    ...(opts.type && { type: opts.type as Prisma.EnumShopTypeFilter['equals'] }),
  };
  const [items, total] = await Promise.all([
    prisma.shop.findMany({
      where, skip: opts.skip, take: opts.limit, orderBy: { ratingAvg: 'desc' },
      select: { id: true, name: true, slug: true, type: true, logoUrl: true, bannerUrl: true, city: true, ratingAvg: true },
    }),
    prisma.shop.count({ where }),
  ]);
  return paged(items, total, opts.page, opts.limit);
}

export async function getBySlug(slug: string) {
  const shop = await prisma.shop.findFirst({
    where: { slug, status: 'APPROVED' },
    include: { paymentMethods: { where: { isEnabled: true }, select: { method: true, extraFee: true } } },
  });
  if (!shop) throw ApiError.notFound('Shop not found');
  const { gstNumber, commissionRate, ...publicShop } = shop;
  return publicShop;
}

export const listMine = (ownerId: string) =>
  prisma.shop.findMany({ where: { ownerId }, include: { paymentMethods: true } });

export async function updateMine(ownerId: string, shopId: string, data: Prisma.ShopUpdateInput) {
  const shop = await prisma.shop.findFirst({ where: { id: shopId, ownerId } });
  if (!shop) throw ApiError.notFound('Shop not found');
  return prisma.shop.update({ where: { id: shopId }, data });
}

export async function listAll(opts: { skip: number; limit: number; page: number; status?: ShopStatus }) {
  const where: Prisma.ShopWhereInput = opts.status ? { status: opts.status } : {};
  const [items, total] = await Promise.all([
    prisma.shop.findMany({
      where, skip: opts.skip, take: opts.limit, orderBy: { createdAt: 'desc' },
      include: { owner: { select: { id: true, name: true, email: true, phone: true } } },
    }),
    prisma.shop.count({ where }),
  ]);
  return paged(items, total, opts.page, opts.limit);
}

export async function setStatus(shopId: string, status: ShopStatus) {
  const shop = await prisma.shop.update({
    where: { id: shopId },
    data: { status, approvedAt: status === 'APPROVED' ? new Date() : undefined },
  });
  // Activate the seller account on first approval
  if (status === 'APPROVED') {
    await prisma.user.updateMany({ where: { id: shop.ownerId, status: 'PENDING' }, data: { status: 'ACTIVE' } });
  }
  const message: Partial<Record<ShopStatus, [string, string]>> = {
    APPROVED: ['Shop approved 🎉', `${shop.name} is live on NammaCart. Buyers can now find and order from it.`],
    REJECTED: ['Shop application not approved', `${shop.name} was not approved. Message the NammaCart team for details.`],
    SUSPENDED: ['Shop suspended', `${shop.name} is hidden from buyers. Message the NammaCart team to resolve this.`],
  };
  const m = message[status];
  if (m) await notify(shop.ownerId, 'SHOP', m[0], m[1], { shopId: shop.id, status });
  return shop;
}
