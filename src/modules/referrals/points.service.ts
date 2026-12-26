import { Prisma } from '@prisma/client';
import { prisma } from '../../config/database';

type Client = Prisma.TransactionClient | typeof prisma;

export async function pointsBalance(userId: string, client: Client = prisma) {
  const agg = await client.referralPoint.aggregate({ _sum: { points: true }, where: { userId } });
  return agg._sum.points ?? 0;
}
