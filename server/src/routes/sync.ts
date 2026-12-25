import { Router } from 'express';
import { can, type SyncSnapshot } from '@isp/shared';
import { prisma } from '../lib/prisma';
import { serializeCustomer } from '../lib/serialize';
import { requirePermission } from '../middleware/auth';
import { loadNetwork } from '../services/network';

/**
 * Snapshot for the mobile app's offline copy: all customers + the fiber network in one call.
 * Express adds an ETag, so `If-None-Match` answers 304 without a body when nothing changed —
 * which needs a stable row order and no timestamps of "now" in here.
 */
export const syncRouter = Router();

syncRouter.get('/', requirePermission('customers:read'), async (req, res) => {
  const [customers, network] = await Promise.all([
    prisma.customer.findMany({ orderBy: { seq: 'asc' } }),
    can(req.user!.role, 'network:read') ? loadNetwork() : null,
  ]);
  const data: SyncSnapshot = {
    customers: customers.map((c) => {
      const { nid: _nid, ...rest } = serializeCustomer(c);
      return rest;
    }),
    network,
  };
  res.json({ data });
});
