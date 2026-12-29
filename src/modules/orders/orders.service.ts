import { OrderStatus, PaymentMethod, Prisma } from '@prisma/client';
import { prisma } from '../../config/database';
import { BUSINESS, LOW_STOCK_THRESHOLD } from '../../constants/business';
import { orderNumber } from '../../lib/codes';
import { money } from '../../lib/http';
import { notify } from '../../lib/notify';
import { ApiError } from '../../utils/ApiError';
import { evaluatePromo } from '../promo-codes/promo.service';
import { pointsBalance } from '../referrals/points.service';

export interface CheckoutInput {
  addressId: string;
  paymentMethod: PaymentMethod;
  paymentMethodsByShop?: Record<string, PaymentMethod>;
  promoCode?: string;
  redeemPoints?: number;
  notes?: string;
}

export const orderInclude = {
  items: true,
  shop: { select: { id: true, name: true, slug: true, phone: true } },
  buyer: { select: { id: true, name: true, email: true, phone: true } },
  payments: { orderBy: { createdAt: 'desc' as const } },
  delivery: true,
  promoCode: { select: { code: true } },
} satisfies Prisma.OrderInclude;

const deliveryFeeFor = (subtotal: number) => (subtotal >= BUSINESS.FREE_DELIVERY_ABOVE ? 0 : BUSINESS.DELIVERY_FEE);

/** Splits proportionally so the parts add up exactly to `total`. */
function splitProportionally(total: number, weights: number[]) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!total || !sum) return weights.map(() => 0);
  const parts = weights.map((w) => money((total * w) / sum));
  parts[parts.length - 1] = money(total - parts.slice(0, -1).reduce((a, b) => a + b, 0));
  return parts;
}

/** Builds a price summary for the buyer's cart without writing anything. */
export async function previewCheckout(userId: string, promoCode?: string, redeemPoints = 0) {
  const cart = await prisma.cart.findUnique({
    where: { userId },
    include: { items: { include: { variant: { include: { product: { include: { shop: { include: { paymentMethods: true } } } } } } } } },
  });
  if (!cart || cart.items.length === 0) throw ApiError.badRequest('Your cart is empty');

  const groups = new Map<string, { shop: (typeof cart.items)[number]['variant']['product']['shop']; items: typeof cart.items; subtotal: number }>();
  for (const item of cart.items) {
    const { product } = item.variant;
    if (!item.variant.isActive || product.status !== 'ACTIVE' || product.shop.status !== 'APPROVED') {
      throw ApiError.badRequest(`"${product.name}" is no longer available — please remove it from your cart`);
    }
    if (item.variant.stock < item.quantity) throw ApiError.badRequest(`Only ${item.variant.stock} left of "${product.name}"`);
    const g = groups.get(product.shopId) ?? { shop: product.shop, items: [], subtotal: 0 };
    g.items.push(item);
    g.subtotal = money(g.subtotal + Number(item.variant.price) * item.quantity);
    groups.set(product.shopId, g);
  }

  const shopGroups = [...groups.values()];
  const subtotals = Object.fromEntries(shopGroups.map((g) => [g.shop.id, g.subtotal]));
  const subtotal = money(shopGroups.reduce((s, g) => s + g.subtotal, 0));

  // Promo discount, allocated to the eligible shop group(s)
  const promoDiscounts = shopGroups.map(() => 0);
  let promo: Awaited<ReturnType<typeof evaluatePromo>>['promo'] | null = null;
  if (promoCode) {
    const result = await evaluatePromo(promoCode, userId, subtotals);
    promo = result.promo;
    const weights = shopGroups.map((g) => (!promo!.shopId || promo!.shopId === g.shop.id ? g.subtotal : 0));
    splitProportionally(result.discount, weights).forEach((d, i) => (promoDiscounts[i] = d));
  }

  // Referral points (1 point = ₹1, capped)
  const balance = await pointsBalance(userId);
  const afterPromo = subtotal - promoDiscounts.reduce((a, b) => a + b, 0);
  const maxPoints = Math.floor((afterPromo * BUSINESS.MAX_POINTS_REDEEM_PERCENT) / 100 / BUSINESS.POINT_VALUE_RUPEES);
  const points = Math.max(0, Math.min(Math.floor(redeemPoints), balance, maxPoints));
  const pointsSplit = splitProportionally(points, shopGroups.map((g, i) => g.subtotal - promoDiscounts[i]!)).map(Math.round);
  // fix rounding so the split adds up to `points`
  if (pointsSplit.length) pointsSplit[pointsSplit.length - 1]! += points - pointsSplit.reduce((a, b) => a + b, 0);

  const orders = shopGroups.map((g, i) => {
    const discount = money(promoDiscounts[i]! + pointsSplit[i]! * BUSINESS.POINT_VALUE_RUPEES);
    const deliveryFee = deliveryFeeFor(g.subtotal);
    return {
      shop: { id: g.shop.id, name: g.shop.name, slug: g.shop.slug },
      paymentMethods: g.shop.paymentMethods.filter((m) => m.isEnabled).map((m) => m.method),
      items: g.items,
      subtotal: g.subtotal,
      promoDiscount: promoDiscounts[i]!,
      pointsRedeemed: pointsSplit[i]!,
      discount,
      deliveryFee,
      total: money(g.subtotal - discount + deliveryFee),
    };
  });

  return {
    orders,
    promo,
    pointsBalance: balance,
    maxRedeemablePoints: Math.min(balance, maxPoints),
    summary: {
      subtotal,
      promoDiscount: money(promoDiscounts.reduce((a, b) => a + b, 0)),
      pointsRedeemed: points,
      deliveryFee: money(orders.reduce((s, o) => s + o.deliveryFee, 0)),
      total: money(orders.reduce((s, o) => s + o.total, 0)),
    },
  };
}

/** Places one order per shop from the buyer's cart, atomically. */
export async function checkout(userId: string, input: CheckoutInput) {
  const address = await prisma.address.findFirst({ where: { id: input.addressId, userId } });
  if (!address) throw ApiError.badRequest('Please choose a delivery address');

  const preview = await previewCheckout(userId, input.promoCode, input.redeemPoints);
  const promisedBy = new Date(Date.now() + BUSINESS.DELIVERY_PROMISE_HOURS * 3_600_000);
  const { id: _id, userId: _u, createdAt: _c, updatedAt: _up, ...addressSnapshot } = address;

  const created = await prisma.$transaction(async (tx) => {
    const orders = [];
    for (const o of preview.orders) {
      const method = input.paymentMethodsByShop?.[o.shop.id] ?? input.paymentMethod;
      if (o.paymentMethods.length && !o.paymentMethods.includes(method)) {
        throw ApiError.badRequest(`${o.shop.name} does not accept ${method.replace('_', ' ')}`);
      }

      const { ownerId } = await tx.shop.findUniqueOrThrow({ where: { id: o.shop.id }, select: { ownerId: true } });

      // Decrement stock only if enough is left (safe under concurrent checkouts)
      for (const item of o.items) {
        const updated = await tx.productVariant.updateMany({
          where: { id: item.variantId, stock: { gte: item.quantity } },
          data: { stock: { decrement: item.quantity } },
        });
        if (updated.count === 0) throw ApiError.conflict(`"${item.variant.product.name}" just went out of stock`);
        // alert the seller once, when this sale takes the variant to or below the threshold
        const before = item.variant.stock;
        const after = before - item.quantity;
        if (before > LOW_STOCK_THRESHOLD && after <= LOW_STOCK_THRESHOLD) {
          const label = `${item.variant.product.name}${item.variant.name ? ` (${item.variant.name})` : ''}`;
          await notify(ownerId, 'STOCK', after <= 0 ? 'Out of stock' : 'Low stock',
            after <= 0 ? `${label} is sold out` : `Only ${after} left of ${label}`, { variantId: item.variantId, productId: item.variant.productId }, tx);
        }
      }

      const order = await tx.order.create({
        data: {
          orderNumber: orderNumber(),
          buyerId: userId,
          shopId: o.shop.id,
          paymentMethod: method,
          shippingAddress: addressSnapshot as Prisma.InputJsonValue,
          subtotal: o.subtotal,
          discount: o.discount,
          deliveryFee: o.deliveryFee,
          total: o.total,
          pointsRedeemed: o.pointsRedeemed,
          promoCodeId: o.promoDiscount > 0 ? preview.promo?.id : undefined,
          notes: input.notes,
          expectedDeliveryAt: promisedBy,
          items: {
            create: o.items.map((i) => ({
              variantId: i.variantId,
              productName: i.variant.product.name,
              variantName: i.variant.name,
              unitPrice: i.variant.price,
              quantity: i.quantity,
              lineTotal: money(Number(i.variant.price) * i.quantity),
            })),
          },
          payments: { create: { method, amount: o.total, provider: method === 'COD' ? 'cash' : 'mock-gateway' } },
          delivery: { create: { promisedBy } },
        },
      });

      if (o.promoDiscount > 0 && preview.promo) {
        await tx.promoRedemption.create({ data: { promoCodeId: preview.promo.id, userId, orderId: order.id, discount: o.promoDiscount } });
      }
      if (o.pointsRedeemed > 0) {
        await tx.referralPoint.create({ data: { userId, points: -o.pointsRedeemed, reason: 'REDEEM', orderId: order.id, note: `Redeemed on ${order.orderNumber}` } });
      }
      await notify(ownerId, 'ORDER', 'New order received', `Order ${order.orderNumber} · ₹${o.total}`, { orderId: order.id }, tx);
      await notify(userId, 'ORDER', 'Order placed', `${o.shop.name} received your order ${order.orderNumber}`, { orderId: order.id }, tx);
      orders.push(order);
    }

    if (preview.promo && preview.summary.promoDiscount > 0) {
      await tx.promoCode.update({ where: { id: preview.promo.id }, data: { usedCount: { increment: 1 } } });
    }
    await tx.cartItem.deleteMany({ where: { cart: { userId } } });
    return orders;
  });

  return prisma.order.findMany({ where: { id: { in: created.map((o) => o.id) } }, include: orderInclude });
}

const SELLER_FLOW: OrderStatus[] = ['PENDING', 'CONFIRMED', 'PACKED', 'SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED'];

async function restock(tx: Prisma.TransactionClient, orderId: string) {
  const items = await tx.orderItem.findMany({ where: { orderId } });
  for (const i of items) await tx.productVariant.update({ where: { id: i.variantId }, data: { stock: { increment: i.quantity } } });
}

export async function cancelOrder(orderId: string, by: { id: string; role: 'BUYER' | 'SELLER' | 'SUPER_ADMIN' }, reason?: string) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: { shop: true, payments: true } });
  if (!order) throw ApiError.notFound('Order not found');
  if (by.role === 'BUYER' && order.buyerId !== by.id) throw ApiError.notFound('Order not found');
  if (by.role === 'SELLER' && order.shop.ownerId !== by.id) throw ApiError.notFound('Order not found');
  const cancellable: OrderStatus[] = by.role === 'BUYER' ? ['PENDING', 'CONFIRMED'] : ['PENDING', 'CONFIRMED', 'PACKED'];
  if (!cancellable.includes(order.status)) throw ApiError.badRequest(`Order can no longer be cancelled (${order.status})`);

  return prisma.$transaction(async (tx) => {
    await restock(tx, order.id);
    const paid = order.paymentStatus === 'SUCCESS';
    if (paid) await tx.payment.updateMany({ where: { orderId: order.id, status: 'SUCCESS' }, data: { status: 'REFUNDED' } });
    if (order.pointsRedeemed > 0) {
      await tx.referralPoint.create({ data: { userId: order.buyerId, points: order.pointsRedeemed, reason: 'ADJUSTMENT', orderId: order.id, note: `Refund for cancelled ${order.orderNumber}` } });
    }
    const updated = await tx.order.update({
      where: { id: order.id },
      data: { status: 'CANCELLED', cancelledAt: new Date(), paymentStatus: paid ? 'REFUNDED' : order.paymentStatus, notes: reason ? `${order.notes ?? ''}\nCancelled: ${reason}`.trim() : order.notes },
      include: orderInclude,
    });
    await notify(order.buyerId, 'ORDER', 'Order cancelled', `${order.orderNumber} was cancelled${paid ? ' — refund initiated' : ''}`, { orderId: order.id }, tx);
    if (by.role === 'BUYER') await notify(order.shop.ownerId, 'ORDER', 'Order cancelled by customer', order.orderNumber, { orderId: order.id }, tx);
    return updated;
  });
}

/** Seller / admin moves an order forward through the fulfilment flow. */
export async function updateStatus(orderId: string, status: OrderStatus, by: { id: string; role: 'SELLER' | 'SUPER_ADMIN' }, tracking?: { partner?: string; trackingNumber?: string }) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: { shop: true } });
  if (!order || (by.role === 'SELLER' && order.shop.ownerId !== by.id)) throw ApiError.notFound('Order not found');
  if (status === 'CANCELLED') return cancelOrder(orderId, by);

  const from = SELLER_FLOW.indexOf(order.status);
  const to = SELLER_FLOW.indexOf(status);
  if (from < 0 || to <= from) throw ApiError.badRequest(`Cannot move order from ${order.status} to ${status}`);
  if (order.paymentMethod !== 'COD' && order.paymentStatus !== 'SUCCESS' && to >= SELLER_FLOW.indexOf('SHIPPED')) {
    throw ApiError.badRequest('Prepaid order is not paid yet');
  }

  return prisma.$transaction(async (tx) => {
    const now = new Date();
    const deliveryStatus = { CONFIRMED: 'PENDING', PACKED: 'ASSIGNED', SHIPPED: 'PICKED_UP', OUT_FOR_DELIVERY: 'IN_TRANSIT', DELIVERED: 'DELIVERED' } as const;
    await tx.delivery.upsert({
      where: { orderId },
      update: {
        status: deliveryStatus[status as keyof typeof deliveryStatus] ?? undefined,
        ...(status === 'SHIPPED' && { pickedUpAt: now }),
        ...(status === 'DELIVERED' && { deliveredAt: now }),
        ...(tracking?.partner && { partner: tracking.partner }),
        ...(tracking?.trackingNumber && { trackingNumber: tracking.trackingNumber }),
      },
      create: { orderId, promisedBy: order.expectedDeliveryAt },
    });

    const data: Prisma.OrderUpdateInput = { status };
    if (status === 'DELIVERED') {
      data.deliveredAt = now;
      if (order.paymentMethod === 'COD') {
        data.paymentStatus = 'SUCCESS';
        await tx.payment.updateMany({ where: { orderId, status: 'PENDING' }, data: { status: 'SUCCESS', paidAt: now } });
      }
      const items = await tx.orderItem.findMany({ where: { orderId }, include: { variant: { select: { productId: true } } } });
      for (const i of items) await tx.product.update({ where: { id: i.variant.productId }, data: { soldCount: { increment: i.quantity } } });

      // Purchase points for the buyer
      const earned = Math.floor(Number(order.total) / 100) * BUSINESS.POINTS_PER_100_RUPEES;
      if (earned > 0) await tx.referralPoint.create({ data: { userId: order.buyerId, points: earned, reason: 'PURCHASE', orderId, note: `Earned on ${order.orderNumber}` } });

      // Referrer bonus on the buyer's first delivered order
      const buyer = await tx.user.findUniqueOrThrow({ where: { id: order.buyerId } });
      const previous = await tx.order.count({ where: { buyerId: order.buyerId, status: 'DELIVERED', id: { not: orderId } } });
      if (buyer.referredById && previous === 0) {
        await tx.referralPoint.create({ data: { userId: buyer.referredById, points: BUSINESS.REFERRER_FIRST_ORDER_POINTS, reason: 'PURCHASE', orderId, note: `${buyer.name} placed their first order` } });
      }
    }

    const updated = await tx.order.update({ where: { id: orderId }, data, include: orderInclude });
    const label = status.replaceAll('_', ' ').toLowerCase();
    await notify(order.buyerId, 'ORDER', `Order ${label}`, `${order.orderNumber} from ${order.shop.name} is ${label}`, { orderId }, tx);
    return updated;
  });
}
