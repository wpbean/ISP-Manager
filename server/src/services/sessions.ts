import { DEVICE_SESSION_IDLE_DAYS, type DeviceSession } from '@isp/shared';
import { prisma } from '../lib/prisma';

const HOUR = 60 * 60 * 1000;
const idleLimit = () => new Date(Date.now() - DEVICE_SESSION_IDLE_DAYS * 24 * HOUR);

/** True if the device session is still valid; records its use (at most one write per hour). */
export async function touchSession(id: string, userId: string): Promise<boolean> {
  const s = await prisma.deviceSession.findUnique({ where: { id } });
  if (!s || s.userId !== userId || s.lastUsedAt < idleLimit()) return false;
  if (Date.now() - s.lastUsedAt.getTime() > HOUR) {
    // updateMany: no error if it was revoked at this very moment.
    await prisma.deviceSession.updateMany({ where: { id }, data: { lastUsedAt: new Date() } });
  }
  return true;
}

export async function activeSessions(userId: string, currentId?: string): Promise<DeviceSession[]> {
  const rows = await prisma.deviceSession.findMany({
    where: { userId, lastUsedAt: { gte: idleLimit() } },
    orderBy: { lastUsedAt: 'desc' },
  });
  return rows.map((s) => ({
    id: s.id,
    name: s.name,
    platform: s.platform,
    appVersion: s.appVersion,
    createdAt: s.createdAt.toISOString(),
    lastUsedAt: s.lastUsedAt.toISOString(),
    current: s.id === currentId,
  }));
}

/** Log out all phones of a user, except `keepId`. */
export async function revokeSessions(userId: string, keepId?: string) {
  await prisma.deviceSession.deleteMany({ where: { userId, ...(keepId ? { id: { not: keepId } } : {}) } });
}

/** Drop idle device sessions and stored idempotent answers older than a day. */
export async function purgeExpired() {
  await prisma.deviceSession.deleteMany({ where: { lastUsedAt: { lt: idleLimit() } } });
  await prisma.idempotencyKey.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 24 * HOUR) } } });
}
