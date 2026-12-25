import { createHash } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { IDEMPOTENCY_HEADER } from '@isp/shared';
import { prisma } from '../lib/prisma';
import { badRequest, HttpError } from '../lib/http';

/**
 * Optional `Idempotency-Key` on JSON POSTs, for clients on bad networks: the request may have
 * succeeded although the phone never got the answer. A retry with the same key gets the first
 * answer back instead of creating the record twice. Failed requests (4xx / 5xx) are not stored,
 * so the same key can be used again after fixing the form.
 */
export async function idempotency(req: Request, res: Response, next: NextFunction) {
  const key = req.get(IDEMPOTENCY_HEADER);
  if (!key || req.method !== 'POST' || !req.is('application/json')) return next();
  if (!/^[\w-]{8,100}$/.test(key)) throw badRequest(`Invalid ${IDEMPOTENCY_HEADER} header`);

  const userId = req.user!.id;
  const requestHash = createHash('sha256').update(`${req.originalUrl}\n${JSON.stringify(req.body)}`).digest('hex');
  const where = { userId_key: { userId, key } };

  // The unique (userId, key) decides who runs the request; skipDuplicates avoids an error for the others.
  const { count } = await prisma.idempotencyKey.createMany({ data: [{ userId, key, requestHash }], skipDuplicates: true });
  if (count === 0) {
    const prev = await prisma.idempotencyKey.findUnique({ where });
    if (prev && prev.requestHash !== requestHash) {
      throw new HttpError(422, `This ${IDEMPOTENCY_HEADER} was already used for a different request`, 'IDEMPOTENCY_KEY_REUSED');
    }
    if (prev?.status == null) {
      throw new HttpError(409, 'This request is still being processed', 'REQUEST_IN_PROGRESS');
    }
    res.status(prev.status).setHeader('Idempotency-Replayed', 'true');
    if (prev.body) res.type('application/json').send(prev.body);
    else res.end();
    return;
  }

  // Store the answer before it leaves, so a retry can never overtake it.
  const end = res.end.bind(res) as (...args: unknown[]) => Response;
  res.end = ((...args: unknown[]) => {
    const [chunk] = args;
    const body = typeof chunk === 'string' || Buffer.isBuffer(chunk) ? chunk.toString() : null;
    const saved =
      res.statusCode < 400
        ? prisma.idempotencyKey.update({ where, data: { status: res.statusCode, body } })
        : prisma.idempotencyKey.delete({ where });
    saved.catch((err: unknown) => console.error('Could not store idempotent answer', err)).finally(() => end(...args));
    return res;
  }) as Response['end'];
  next();
}
