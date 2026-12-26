import { Request } from 'express';

export const getPagination = (req: Request, maxLimit = 100) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(maxLimit, Math.max(1, Number(req.query.limit) || 20));
  return { page, limit, skip: (page - 1) * limit };
};

export const paged = <T>(items: T[], total: number, page: number, limit: number) => ({
  items,
  meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
});
