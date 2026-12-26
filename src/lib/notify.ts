import { Prisma } from '@prisma/client';
import { prisma } from '../config/database';

type Client = Prisma.TransactionClient | typeof prisma;

/** In-app notification. Push / SMS / email fan-out would hang off this (jobs/). */
export const notify = (
  userId: string,
  type: 'ORDER' | 'OFFER' | 'GREETING' | 'SYSTEM' | 'SUPPORT' | 'RETURN' | 'SHOP',
  title: string,
  body: string,
  data?: Prisma.InputJsonValue,
  client: Client = prisma,
) => client.notification.create({ data: { userId, type, title, body, data } });
