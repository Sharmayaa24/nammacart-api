import { Request, Response } from 'express';
import { getPagination } from '../../utils/pagination';
import { created, ok } from '../../utils/response';
import * as svc from './products.service';

export const list = async (req: Request, res: Response) =>
  ok(res, await svc.list({
    ...getPagination(req),
    shopSlug: req.query.shop as string | undefined,
    categorySlug: req.query.category as string | undefined,
    q: req.query.q as string | undefined,
    featured: req.query.featured === 'true',
    sort: req.query.sort as string | undefined,
  }));

export const getOne = async (req: Request, res: Response) =>
  ok(res, await svc.getOne(req.params.shopSlug as string, req.params.productSlug as string));

export const create = async (req: Request, res: Response) =>
  created(res, await svc.create(req.user!.id, req.body), 'Product created');

export const listMine = async (req: Request, res: Response) =>
  ok(res, await svc.listForSeller(req.user!.id, getPagination(req)));
