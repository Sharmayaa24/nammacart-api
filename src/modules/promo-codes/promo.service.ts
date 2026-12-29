import { Prisma, PromoCode } from '@prisma/client';
import { prisma } from '../../config/database';
import { money } from '../../lib/http';
import { ApiError } from '../../utils/ApiError';

type Client = Prisma.TransactionClient | typeof prisma;

/**
 * Validates a promo for a buyer against per-shop subtotals.
 * Platform promos (shopId null) apply to the whole cart; shop promos only to that shop's items.
 */
export async function evaluatePromo(
  code: string,
  userId: string,
  subtotalsByShop: Record<string, number>,
  client: Client = prisma,
): Promise<{ promo: PromoCode; discount: number; eligibleSubtotal: number }> {
  const promo = await client.promoCode.findUnique({ where: { code: code.trim().toUpperCase() } });
  const now = new Date();
  if (!promo || !promo.isActive || promo.validFrom > now || promo.validTo < now) throw ApiError.badRequest('Invalid or expired promo code');
  if (promo.usageLimit !== null && promo.usedCount >= promo.usageLimit) throw ApiError.badRequest('This promo code has been fully used');

  const used = await client.promoRedemption.count({ where: { promoCodeId: promo.id, userId } });
  if (used >= promo.perUserLimit) throw ApiError.badRequest('You have already used this promo code');

  const eligibleSubtotal = promo.shopId
    ? subtotalsByShop[promo.shopId] ?? 0
    : Object.values(subtotalsByShop).reduce((a, b) => a + b, 0);
  if (eligibleSubtotal <= 0) throw ApiError.badRequest('This promo code is not valid for the items in your cart');
  if (eligibleSubtotal < Number(promo.minOrderAmount)) {
    throw ApiError.badRequest(`Add items worth ₹${Number(promo.minOrderAmount) - eligibleSubtotal} more to use this code`);
  }

  let discount = promo.discountType === 'PERCENT' ? (eligibleSubtotal * Number(promo.value)) / 100 : Number(promo.value);
  if (promo.maxDiscount !== null) discount = Math.min(discount, Number(promo.maxDiscount));
  return { promo, discount: money(Math.min(discount, eligibleSubtotal)), eligibleSubtotal };
}
