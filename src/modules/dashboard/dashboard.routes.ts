import { Router } from 'express';
import { Prisma, Role } from '@prisma/client';
import { prisma } from '../../config/database';
import { asyncHandler } from '../../utils/asyncHandler';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { ok } from '../../utils/response';

const router = Router();

/** Business days are counted in India Standard Time (UTC+5:30). */
const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

/** Revenue and order count per IST day for the last `days` days (non-cancelled orders). */
async function salesTrend(days: number, shopOwnerId?: string) {
  // IST calendar date of today, at 00:00, held in UTC fields so toISOString() yields the IST date
  const todayIst = new Date(Date.now() + IST_OFFSET_MS);
  todayIst.setUTCHours(0, 0, 0, 0);
  const firstDayIst = new Date(todayIst.getTime() - (days - 1) * DAY_MS);
  const since = new Date(firstDayIst.getTime() - IST_OFFSET_MS); // the real instant IST midnight occurred
  const rows = await prisma.$queryRaw<{ day: Date; revenue: number; orders: bigint }[]>`
    SELECT date_trunc('day', o."createdAt" + interval '330 minutes') AS day,
           COALESCE(SUM(o.total), 0)::float AS revenue, COUNT(*) AS orders
    FROM orders o JOIN shops s ON s.id = o."shopId"
    WHERE o."createdAt" >= ${since} AND o.status <> 'CANCELLED'
    ${shopOwnerId ? Prisma.sql`AND s."ownerId" = ${shopOwnerId}::uuid` : Prisma.empty}
    GROUP BY 1 ORDER BY 1`;
  const byDay = new Map(rows.map((r) => [new Date(r.day).toISOString().slice(0, 10), r]));
  return Array.from({ length: days }, (_, i) => {
    const key = new Date(firstDayIst.getTime() + i * DAY_MS).toISOString().slice(0, 10);
    const r = byDay.get(key);
    return { date: key, revenue: r ? Number(r.revenue) : 0, orders: r ? Number(r.orders) : 0 };
  });
}

async function topProducts(shopOwnerId?: string) {
  return prisma.product.findMany({
    where: { soldCount: { gt: 0 }, ...(shopOwnerId && { shop: { ownerId: shopOwnerId } }) },
    orderBy: { soldCount: 'desc' }, take: 5,
    select: { id: true, name: true, soldCount: true, ratingAvg: true, shop: { select: { name: true } } },
  });
}

router.get('/admin', authenticate, authorize(Role.SUPER_ADMIN), asyncHandler(async (_req, res) => {
  const [buyers, sellers, shops, pendingShops, products, orders, revenue, openTickets, pendingReturns, trend, top, statusGroups, recentOrders] = await Promise.all([
    prisma.user.count({ where: { role: 'BUYER' } }),
    prisma.user.count({ where: { role: 'SELLER' } }),
    prisma.shop.count({ where: { status: 'APPROVED' } }),
    prisma.shop.count({ where: { status: 'PENDING' } }),
    prisma.product.count({ where: { status: 'ACTIVE' } }),
    prisma.order.count(),
    prisma.order.aggregate({ _sum: { total: true }, where: { paymentStatus: 'SUCCESS' } }),
    prisma.supportTicket.count({ where: { status: { in: ['OPEN', 'IN_PROGRESS'] } } }),
    prisma.returnRequest.count({ where: { status: 'REQUESTED' } }),
    salesTrend(14),
    topProducts(),
    prisma.order.groupBy({ by: ['status'], _count: true }),
    prisma.order.findMany({ take: 6, orderBy: { createdAt: 'desc' }, select: { id: true, orderNumber: true, total: true, status: true, createdAt: true, shop: { select: { name: true } }, buyer: { select: { name: true } } } }),
  ]);
  ok(res, {
    buyers, sellers, shops, pendingShops, products, orders, openTickets, pendingReturns,
    revenue: revenue._sum.total ?? 0, trend, topProducts: top,
    ordersByStatus: Object.fromEntries(statusGroups.map((g) => [g.status, g._count])), recentOrders,
  });
}));

router.get('/seller', authenticate, authorize(Role.SELLER), asyncHandler(async (req, res) => {
  const ownerId = req.user!.id;
  const shopFilter = { shop: { ownerId } };
  const [products, orders, pendingOrders, revenue, lowStock, trend, top, rating, recentOrders, shop] = await Promise.all([
    prisma.product.count({ where: shopFilter }),
    prisma.order.count({ where: shopFilter }),
    prisma.order.count({ where: { ...shopFilter, status: { in: ['PENDING', 'CONFIRMED', 'PACKED'] } } }),
    prisma.order.aggregate({ _sum: { total: true }, where: { ...shopFilter, paymentStatus: 'SUCCESS' } }),
    prisma.productVariant.count({ where: { isActive: true, stock: { lte: 5 }, product: shopFilter } }),
    salesTrend(14, ownerId),
    topProducts(ownerId),
    prisma.product.aggregate({ _avg: { ratingAvg: true }, where: { ...shopFilter, ratingCount: { gt: 0 } } }),
    prisma.order.findMany({ where: shopFilter, take: 6, orderBy: { createdAt: 'desc' }, select: { id: true, orderNumber: true, total: true, status: true, createdAt: true, buyer: { select: { name: true } } } }),
    prisma.shop.findFirst({ where: { ownerId }, select: { id: true, name: true, slug: true, status: true, type: true } }),
  ]);
  ok(res, {
    shop, products, orders, pendingOrders, lowStock, revenue: revenue._sum.total ?? 0,
    avgRating: Number(rating._avg.ratingAvg ?? 0), trend, topProducts: top, recentOrders,
  });
}));

export default router;
