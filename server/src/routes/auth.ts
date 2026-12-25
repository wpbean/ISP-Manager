import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { changePasswordSchema, loginSchema } from '@isp/shared';
import { prisma } from '../lib/prisma';
import { HttpError, notFound } from '../lib/http';
import { serializeUser } from '../lib/serialize';
import { activeSessions, revokeSessions } from '../services/sessions';
import { authenticate, signDeviceToken, signToken } from '../middleware/auth';

export const authRouter = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { message: 'Too many login attempts, please try again later', code: 'RATE_LIMITED' } },
});

authRouter.post('/login', loginLimiter, async (req, res) => {
  const { email, password, device } = loginSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    throw new HttpError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
  }
  if (!user.isActive) throw new HttpError(403, 'Your account is disabled', 'ACCOUNT_DISABLED');

  const updated = await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  let token: string;
  if (device) {
    const session = await prisma.deviceSession.create({ data: { ...device, userId: user.id } });
    token = signDeviceToken(updated, session.id);
  } else token = signToken(updated);
  res.json({ token, user: serializeUser(updated) });
});

authRouter.get('/me', authenticate, async (req, res) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
  res.json({ user: serializeUser(user) });
});

authRouter.post('/change-password', authenticate, async (req, res) => {
  const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw new HttpError(400, 'Current password is incorrect', 'INVALID_PASSWORD');
  }
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(newPassword, 10) } });
  // A changed password logs out the user's other phones.
  await revokeSessions(user.id, req.sessionId);
  res.json({ ok: true });
});

// ---- Mobile device sessions (own devices only) --------------------------------
authRouter.post('/logout', authenticate, async (req, res) => {
  // Web tokens have no session: the client just forgets them.
  if (req.sessionId) await prisma.deviceSession.deleteMany({ where: { id: req.sessionId } });
  res.status(204).end();
});

authRouter.get('/sessions', authenticate, async (req, res) => {
  res.json({ data: await activeSessions(req.user!.id, req.sessionId) });
});

authRouter.delete('/sessions/:id', authenticate, async (req, res) => {
  const { count } = await prisma.deviceSession.deleteMany({ where: { id: String(req.params.id), userId: req.user!.id } });
  if (!count) throw notFound('Device');
  res.status(204).end();
});
