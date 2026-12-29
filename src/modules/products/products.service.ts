import { Prisma } from '@prisma/client';
import { prisma } from '../../config/database';
import { ApiError } from '../../utils/ApiError';
import { paged } from '../../utils/pagination';
import { slugify } from '../../utils/slugify';
import { CreateProductInput } from './products.validation';

const listInclude = {
  images: { take: 1, orderBy: { sortOrder: 'asc' } },
  variants: { where: { isActive: true }, take: 1, orderBy: { price: 'asc' } },
  shop: { select: { id: true, name: true, slug: true } },
} satisfies Prisma.ProductInclude;

const SORTS: Record<string, Prisma.ProductOrderByWithRelationInput> = {
  popular: { soldCount: 'desc' },
  newest: { createdAt: 'desc' },
  rating: { ratingAvg: 'desc' },
};

export async function list(opts: {
  skip: number; limit: number; page: number;
  shopSlug?: string; categorySlug?: string; q?: string; featured?: boolean; sort?: string;
}) {
  const where: Prisma.ProductWhereInput = {
    status: 'ACTIVE',
    shop: { status: 'APPROVED', ...(opts.shopSlug && { slug: opts.shopSlug }) },
    // a parent category also matches its sub-categories
    ...(opts.categorySlug && { category: { OR: [{ slug: opts.categorySlug }, { parent: { slug: opts.categorySlug } }] } }),
    ...(opts.featured && { isFeatured: true }),
    // Basic DB search — swap for Elasticsearch (modules/search) at scale
    ...(opts.q && {
      OR: [
        { name: { contains: opts.q, mode: 'insensitive' } },
        { brand: { contains: opts.q, mode: 'insensitive' } },
        { searchKeywords: { has: opts.q.toLowerCase() } },
      ],
    }),
  };
  const [items, total] = await Promise.all([
    prisma.product.findMany({ where, skip: opts.skip, take: opts.limit, orderBy: SORTS[opts.sort ?? ''] ?? SORTS.popular, include: listInclude }),
    prisma.product.count({ where }),
  ]);
  return paged(items, total, opts.page, opts.limit);
}

export async function getOne(shopSlug: string, productSlug: string) {
  const product = await prisma.product.findFirst({
    where: { slug: productSlug, status: 'ACTIVE', shop: { slug: shopSlug, status: 'APPROVED' } },
    include: {
      images: { orderBy: { sortOrder: 'asc' } },
      variants: { where: { isActive: true } },
      shop: { select: { id: true, name: true, slug: true, logoUrl: true, ratingAvg: true } },
      category: { select: { id: true, name: true, slug: true } },
    },
  });
  if (!product) throw ApiError.notFound('Product not found');
  return product;
}

export async function create(sellerId: string, input: CreateProductInput) {
  const shop = await prisma.shop.findFirst({ where: { id: input.shopId, ownerId: sellerId } });
  if (!shop) throw ApiError.forbidden('You do not own this shop');
  const { images, variants, ...data } = input;
  return prisma.product.create({
    data: {
      ...data,
      translations: data.translations as Prisma.InputJsonValue | undefined,
      slug: `${slugify(input.name)}-${Date.now().toString(36)}`,
      searchKeywords: input.searchKeywords.map((k) => k.toLowerCase()),
      images: { create: images.map((img, i) => ({ ...img, sortOrder: i })) },
      variants: {
        create: variants.map((v) => ({ ...v, attributes: v.attributes as Prisma.InputJsonValue | undefined })),
      },
    },
    include: { images: true, variants: true },
  });
}

export async function listForSeller(sellerId: string, opts: { skip: number; limit: number; page: number }) {
  const where: Prisma.ProductWhereInput = { shop: { ownerId: sellerId } };
  const [items, total] = await Promise.all([
    prisma.product.findMany({ where, skip: opts.skip, take: opts.limit, orderBy: { createdAt: 'desc' }, include: listInclude }),
    prisma.product.count({ where }),
  ]);
  return paged(items, total, opts.page, opts.limit);
}

const ownedProduct = async (sellerId: string, productId: string) => {
  const product = await prisma.product.findFirst({ where: { id: productId, shop: { ownerId: sellerId } }, include: { variants: true } });
  if (!product) throw ApiError.notFound('Product not found');
  return product;
};

export async function getForSeller(sellerId: string, productId: string) {
  await ownedProduct(sellerId, productId);
  return prisma.product.findUnique({ where: { id: productId }, include: { images: { orderBy: { sortOrder: 'asc' } }, variants: { orderBy: { createdAt: 'asc' } }, category: true } });
}

export async function update(sellerId: string, productId: string, input: import('./products.validation').UpdateProductInput) {
  const product = await ownedProduct(sellerId, productId);
  const { images, variants, ...data } = input;
  return prisma.$transaction(async (tx) => {
    if (images) {
      await tx.productImage.deleteMany({ where: { productId } });
      await tx.productImage.createMany({ data: images.map((img, i) => ({ ...img, productId, sortOrder: i })) });
    }
    if (variants) {
      const keep = variants.filter((v) => v.id).map((v) => v.id!);
      // Variants referenced by orders are deactivated, never deleted
      for (const old of product.variants.filter((v) => !keep.includes(v.id))) {
        const used = await tx.orderItem.count({ where: { variantId: old.id } });
        if (used) await tx.productVariant.update({ where: { id: old.id }, data: { isActive: false } });
        else await tx.productVariant.delete({ where: { id: old.id } });
      }
      for (const { id, ...v } of variants) {
        if (id && product.variants.some((x) => x.id === id)) await tx.productVariant.update({ where: { id }, data: v });
        else await tx.productVariant.create({ data: { ...v, productId } });
      }
    }
    return tx.product.update({
      where: { id: productId },
      data: { ...data, ...(data.searchKeywords && { searchKeywords: data.searchKeywords.map((k) => k.toLowerCase()) }) },
      include: { images: true, variants: true },
    });
  });
}

export async function remove(sellerId: string, productId: string) {
  await ownedProduct(sellerId, productId);
  const ordered = await prisma.orderItem.count({ where: { variant: { productId } } });
  if (ordered) {
    await prisma.product.update({ where: { id: productId }, data: { status: 'INACTIVE' } });
    return { archived: true };
  }
  await prisma.product.delete({ where: { id: productId } });
  return { archived: false };
}

export async function updateStock(sellerId: string, updates: { variantId: string; stock: number }[]) {
  const ids = updates.map((u) => u.variantId);
  const owned = await prisma.productVariant.count({ where: { id: { in: ids }, product: { shop: { ownerId: sellerId } } } });
  if (owned !== ids.length) throw ApiError.forbidden('Some variants do not belong to your shop');
  await prisma.$transaction(updates.map((u) => prisma.productVariant.update({ where: { id: u.variantId }, data: { stock: u.stock } })));
}

export async function inventory(sellerId: string) {
  return prisma.productVariant.findMany({
    where: { product: { shop: { ownerId: sellerId } }, isActive: true },
    orderBy: [{ stock: 'asc' }],
    include: { product: { select: { id: true, name: true, status: true } } },
  });
}

export async function listAll(opts: { skip: number; limit: number; page: number; q?: string }) {
  const where: Prisma.ProductWhereInput = opts.q ? { name: { contains: opts.q, mode: 'insensitive' } } : {};
  const [items, total] = await Promise.all([
    prisma.product.findMany({ where, skip: opts.skip, take: opts.limit, orderBy: { createdAt: 'desc' }, include: { ...listInclude, category: { select: { name: true } } } }),
    prisma.product.count({ where }),
  ]);
  return paged(items, total, opts.page, opts.limit);
}
