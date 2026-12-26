import { z } from 'zod';

export const registerBuyerSchema = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email(),
  phone: z.string().min(10).max(20).optional(),
  password: z.string().min(8).max(72),
  preferredLanguage: z.string().max(8).optional(),
  referralCode: z.string().max(16).optional(),
});

export const registerSellerSchema = registerBuyerSchema.extend({
  shop: z.object({
    name: z.string().min(2).max(150),
    type: z.enum(['RETAIL', 'WHOLESALE', 'CUSTOM']).default('RETAIL'),
    size: z.enum(['SMALL', 'MEDIUM', 'LARGE']).default('SMALL'),
    phone: z.string().optional(),
    city: z.string().optional(),
    gstNumber: z.string().optional(),
  }),
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const refreshSchema = z.object({ refreshToken: z.string().min(10).optional() }).default({});

export type RegisterBuyerInput = z.infer<typeof registerBuyerSchema>;
export type RegisterSellerInput = z.infer<typeof registerSellerSchema>;
