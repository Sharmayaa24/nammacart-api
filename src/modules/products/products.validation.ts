import { z } from 'zod';

export const createProductSchema = z.object({
  shopId: z.string().uuid(),
  categoryId: z.string().uuid(),
  name: z.string().min(2).max(200),
  description: z.string().optional(),
  brand: z.string().optional(),
  status: z.enum(['DRAFT', 'ACTIVE', 'INACTIVE']).default('DRAFT'),
  searchKeywords: z.array(z.string()).default([]),
  translations: z.record(z.string(), z.unknown()).optional(),
  images: z.array(z.object({ url: z.string().url(), alt: z.string().optional() })).default([]),
  variants: z.array(z.object({
    sku: z.string().min(1),
    name: z.string().default('Default'),
    price: z.number().positive(),
    mrp: z.number().positive(),
    wholesalePrice: z.number().positive().optional(),
    minWholesaleQty: z.number().int().positive().optional(),
    stock: z.number().int().min(0).default(0),
    attributes: z.record(z.string(), z.unknown()).optional(),
  })).min(1),
});

export type CreateProductInput = z.infer<typeof createProductSchema>;

export const updateProductSchema = z.object({
  categoryId: z.string().uuid().optional(),
  name: z.string().min(2).max(200).optional(),
  description: z.string().optional().nullable(),
  brand: z.string().optional().nullable(),
  status: z.enum(['DRAFT', 'ACTIVE', 'INACTIVE', 'OUT_OF_STOCK']).optional(),
  isFeatured: z.boolean().optional(),
  searchKeywords: z.array(z.string()).optional(),
  images: z.array(z.object({ url: z.string().url(), alt: z.string().optional() })).optional(),
  variants: z.array(z.object({
    id: z.string().uuid().optional(),
    sku: z.string().min(1),
    name: z.string().default('Default'),
    price: z.number().positive(),
    mrp: z.number().positive(),
    wholesalePrice: z.number().positive().optional().nullable(),
    minWholesaleQty: z.number().int().positive().optional().nullable(),
    stock: z.number().int().min(0),
    isActive: z.boolean().default(true),
  })).min(1).optional(),
});

export const stockSchema = z.object({ updates: z.array(z.object({ variantId: z.string().uuid(), stock: z.number().int().min(0) })).min(1) });

export type UpdateProductInput = z.infer<typeof updateProductSchema>;
