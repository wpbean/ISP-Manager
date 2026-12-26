import { createApp } from './app';
import { env } from './lib/env';
import { prisma } from './lib/prisma';
import { purgeExpired } from './services/sessions';
import { syncDueOlts } from './services/olt/sync';

const app = createApp();
const server = app.listen(env.port, () => {
  console.log(`ISP Manager API listening on http://localhost:${env.port} (tz: ${env.timezone})`);
});

const purge = () => void purgeExpired().catch((e) => console.error('Cleanup failed', e));
purge();
setInterval(purge, 60 * 60 * 1000).unref();

setInterval(() => void syncDueOlts().catch((e) => console.error('OLT schedule failed', e)), 60_000).unref();

const shutdown = async () => {
  server.close();
  await prisma.$disconnect();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
