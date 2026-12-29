import { app } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { prisma } from './config/database';
import { initRealtime } from './realtime/io';

const server = app.listen(env.PORT, () => {
  logger.info(`🛒 NammaCart API running on http://localhost:${env.PORT}`);
});
initRealtime(server);

// Graceful shutdown (important when running many instances behind a load balancer)
const shutdown = async (signal: string) => {
  logger.info(`${signal} received, shutting down`);
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
