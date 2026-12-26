import { Router } from 'express';
import { prisma } from '../../config/database';
import { q } from '../../lib/http';
import { asyncHandler } from '../../utils/asyncHandler';
import { ok } from '../../utils/response';

/**
 * Search suggestions & price comparison, served from PostgreSQL.
 * At scale, move these queries to Elasticsearch/OpenSearch (ELASTICSEARCH_URL) — the response shapes can stay the same.
 */
const router = Router();

router.get('/suggest', asyncHandler(async (req, res) => {
  const term = q(req, 'q')?.trim() ?? '';
  if (term.length < 2) return ok(res, { products: [], shops: [], categories: [] });
  const [products, shops, categories] = await Promise.all([
    prisma.product.findMany({
      where: { status: 'ACTIVE', shop: { status: 'APPROVED' }, OR: [{ name: { contains: term, mode: 'insensitive' } }, { searchKeywords: { has: term.toLowerCase() } }] },
      take: 6, orderBy: { soldCount: 'desc' },
      select: { id: true, name: true, slug: true, shop: { select: { slug: true, name: true } } },
    }),
    prisma.shop.findMany({ where: { status: 'APPROVED', name: { contains: term, mode: 'insensitive' } }, take: 3, select: { id: true, name: true, slug: true } }),
    prisma.category.findMany({ where: { isActive: true, name: { contains: term, mode: 'insensitive' } }, take: 3, select: { id: true, name: true, slug: true } }),
  ]);
  ok(res, { products, shops, categories });
}));

/** Payment & price comparison across shops for the same kind of product */
router.get('/compare', asyncHandler(async (req, res) => {
  const term = q(req, 'q')?.trim() ?? '';
  if (term.length < 2) return ok(res, []);
  const products = await prisma.product.findMany({
    where: { status: 'ACTIVE', shop: { status: 'APPROVED' }, OR: [{ name: { contains: term, mode: 'insensitive' } }, { searchKeywords: { has: term.toLowerCase() } }] },
    take: 40,
    include: {
      variants: { where: { isActive: true }, orderBy: { price: 'asc' } },
      shop: { select: { id: true, name: true, slug: true, city: true, ratingAvg: true, paymentMethods: { where: { isEnabled: true }, select: { method: true, extraFee: true } } } },
    },
  });
  const rows = products.flatMap((p) => p.variants.map((v) => ({
    productId: p.id, productName: p.name, productSlug: p.slug, variantId: v.id, variantName: v.name,
    price: Number(v.price), mrp: Number(v.mrp), stock: v.stock, shop: p.shop, ratingAvg: Number(p.ratingAvg),
  })));
  ok(res, rows.sort((a, b) => a.price - b.price));
}));

export default router;
