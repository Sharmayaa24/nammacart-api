import { Router } from 'express';
import { Prisma, Role } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/database';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { validate } from '../../middlewares/validate.middleware';
import { param, q } from '../../lib/http';
import { asyncHandler } from '../../utils/asyncHandler';
import { created, ok } from '../../utils/response';

const router = Router();

const schema = z.object({
  title: z.string().min(2).max(150),
  message: z.string().min(2).max(1000),
  translations: z.record(z.string(), z.object({ title: z.string(), message: z.string() })).optional(),
  bannerUrl: z.string().url().optional().or(z.literal('')).transform((v) => v || null),
  eventDate: z.coerce.date(),
  showFrom: z.coerce.date(),
  showUntil: z.coerce.date(),
  isActive: z.boolean().default(true),
});

// Public: active greetings, localised with ?lang=ta
router.get('/active', asyncHandler(async (req, res) => {
  const now = new Date();
  const lang = q(req, 'lang') ?? 'en';
  const items = await prisma.greeting.findMany({ where: { isActive: true, showFrom: { lte: now }, showUntil: { gte: now } }, orderBy: { eventDate: 'asc' } });
  ok(res, items.map((g) => {
    const t = (g.translations as Record<string, { title: string; message: string }> | null)?.[lang];
    return { ...g, title: t?.title ?? g.title, message: t?.message ?? g.message };
  }));
}));

router.use(authenticate, authorize(Role.SUPER_ADMIN));
router.get('/', asyncHandler(async (_req, res) => ok(res, await prisma.greeting.findMany({ orderBy: { eventDate: 'desc' } }))));
router.post('/', validate(schema), asyncHandler(async (req, res) => created(res, await prisma.greeting.create({ data: req.body as Prisma.GreetingCreateInput }), 'Greeting created')));
router.patch('/:id', validate(schema), asyncHandler(async (req, res) => ok(res, await prisma.greeting.update({ where: { id: param(req, 'id') }, data: req.body as Prisma.GreetingUpdateInput }), 'Greeting updated')));
router.delete('/:id', asyncHandler(async (req, res) => { await prisma.greeting.delete({ where: { id: param(req, 'id') } }); ok(res, null, 'Greeting deleted'); }));

export default router;
