import { Router } from 'express';
import { oltCreateSchema, oltHistorySchema, oltTestSchema, oltUpdateSchema, onuLinkSchema } from '@isp/shared';
import { prisma } from '../lib/prisma';
import { badRequest, notFound } from '../lib/http';
import { requirePermission } from '../middleware/auth';
import { isSyncing, linkOnu, listOlts, oltHistory, onuInclude, serializeOnu, snmpReport, startSync, testOlt } from '../services/olt/sync';

/** OLTs polled over SNMP (read only) and their ONUs. */
export const oltsRouter = Router();
const read = requirePermission('network:read');
const manage = requirePermission('network:manage');

const one = async (id: string) => {
  const [olt] = await listOlts({ id });
  if (!olt) throw notFound('OLT');
  return olt;
};

oltsRouter.get('/', read, async (_req, res) => {
  res.json({ data: await listOlts() });
});

oltsRouter.post('/', manage, async (req, res) => {
  const olt = await prisma.olt.create({ data: oltCreateSchema.parse(req.body) });
  startSync(olt.id);
  res.status(201).json({ data: await one(olt.id) });
});

oltsRouter.post('/test', manage, async (req, res) => {
  const { id, ...input } = oltTestSchema.parse(req.body);
  let community = input.community;
  if (!community && id) {
    const saved = await prisma.olt.findUnique({ where: { id } });
    if (!saved) throw notFound('OLT');
    // The saved community only ever goes to the saved device.
    if (saved.host !== input.host || saved.snmpPort !== input.snmpPort) throw badRequest('Enter the SNMP community again to test a changed address');
    community = saved.community;
  }
  if (!community) throw badRequest('SNMP community is required');
  res.json({ data: await testOlt({ ...input, community }) });
});

oltsRouter.get('/:id', read, async (req, res) => {
  res.json({ data: await one(String(req.params.id)) });
});

oltsRouter.patch('/:id', manage, async (req, res) => {
  const id = String(req.params.id);
  const data = oltUpdateSchema.parse(req.body);
  const saved = await prisma.olt.findUnique({ where: { id } });
  if (!saved) throw notFound('OLT');
  const moved = (data.host ?? saved.host) !== saved.host || (data.snmpPort ?? saved.snmpPort) !== saved.snmpPort;
  if (moved && !data.community) throw badRequest('Enter the SNMP community again when changing the address');
  await prisma.olt.update({ where: { id }, data });
  const changed = (k: 'vendor' | 'snmpVersion') => data[k] !== undefined && data[k] !== saved[k];
  if (moved || data.community || changed('vendor') || changed('snmpVersion')) startSync(id);
  res.json({ data: await one(id) });
});

oltsRouter.delete('/:id', manage, async (req, res) => {
  await prisma.olt.delete({ where: { id: String(req.params.id) } });
  res.status(204).end();
});

/** Runs in the background (large OLTs take minutes): poll GET /olts/:id until `syncing` is false. */
oltsRouter.post('/:id/sync', manage, async (req, res) => {
  const id = String(req.params.id);
  await one(id);
  if (!isSyncing(id)) startSync(id);
  res.status(202).json({ data: await one(id) });
});

/** CPU, RAM, temperature and online ONUs over time: one sample per successful sync. */
oltsRouter.get('/:id/history', read, async (req, res) => {
  const { hours } = oltHistorySchema.parse(req.query);
  const olt = await one(String(req.params.id));
  res.json({ data: await oltHistory(olt.id, olt.syncIntervalMin, hours) });
});

oltsRouter.get('/:id/onus', read, async (req, res) => {
  const id = String(req.params.id);
  await one(id);
  const onus = await prisma.oltOnu.findMany({
    where: { oltId: id },
    include: onuInclude,
    orderBy: [{ ponNo: { sort: 'asc', nulls: 'last' } }, { onuNo: { sort: 'asc', nulls: 'last' } }, { position: 'asc' }],
  });
  res.json({ data: onus.map(serializeOnu) });
});

oltsRouter.put('/:id/onus/:onuId/customer', manage, async (req, res) => {
  const { customerId } = onuLinkSchema.parse(req.body);
  res.json({ data: serializeOnu(await linkOnu(String(req.params.id), String(req.params.onuId), customerId)) });
});

oltsRouter.get('/:id/snmp-report', manage, async (req, res) => {
  const olt = await prisma.olt.findUnique({ where: { id: String(req.params.id) } });
  if (!olt) throw notFound('OLT');
  const report = await snmpReport(olt);
  res.setHeader('Content-Disposition', `attachment; filename="snmp-report-${olt.name.replace(/[^\w-]+/g, '_')}.txt"`);
  res.type('text/plain').send(report);
});
