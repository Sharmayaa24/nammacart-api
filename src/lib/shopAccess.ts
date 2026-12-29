import { prisma } from '../config/database';
import { ApiError } from '../utils/ApiError';

/** Returns the seller's shop (first one, or the one given) or throws 403. */
export async function getSellerShop(sellerId: string, shopId?: string) {
  const shop = await prisma.shop.findFirst({
    where: { ownerId: sellerId, ...(shopId && { id: shopId }) },
    orderBy: { createdAt: 'asc' },
  });
  if (!shop) throw ApiError.forbidden('No shop found for this seller');
  return shop;
}

export const sellerShopIds = async (sellerId: string) =>
  (await prisma.shop.findMany({ where: { ownerId: sellerId }, select: { id: true } })).map((s) => s.id);
