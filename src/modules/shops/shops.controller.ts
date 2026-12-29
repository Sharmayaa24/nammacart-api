import { Request, Response } from 'express';
import { ShopStatus } from '@prisma/client';
import { getPagination } from '../../utils/pagination';
import { ok } from '../../utils/response';
import * as svc from './shops.service';

export const listPublic = async (req: Request, res: Response) =>
  ok(res, await svc.listPublic({ ...getPagination(req), city: req.query.city as string, type: req.query.type as string }));

export const getBySlug = async (req: Request, res: Response) => ok(res, await svc.getBySlug(req.params.slug as string));

export const listMine = async (req: Request, res: Response) => ok(res, await svc.listMine(req.user!.id));

export const updateMine = async (req: Request, res: Response) =>
  ok(res, await svc.updateMine(req.user!.id, req.params.id as string, req.body), 'Shop updated');

export const listAll = async (req: Request, res: Response) =>
  ok(res, await svc.listAll({ ...getPagination(req), status: req.query.status as ShopStatus | undefined }));

export const setStatus = async (req: Request, res: Response) =>
  ok(res, await svc.setStatus(req.params.id as string, req.body.status), 'Shop status updated');
