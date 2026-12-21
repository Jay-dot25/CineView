import { validateServerEnv } from '@/server/env';
import { createHash, createHmac, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '@/server/db';
import { users, sessions } from '@/db/schema';

const scrypt = promisify(scryptCallback);
export const credentialsSchema = z.object({ email: z.string().trim().email().max(254).transform(s => s.toLowerCase()), password: z.string().min(8).max(128) }).strict();
export const COOKIE = 'cineview_session';
const TTL = 7 * 86400;
const fallbackSecret = randomBytes(32).toString('hex');
function secret() {
  const value = validateServerEnv(process.env).sessionSecret;
  if (process.env.NODE_ENV === 'production' && (!value || value.length < 32)) throw new Error('SESSION_SECRET must be at least 32 characters');
  return value || fallbackSecret;
}
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
function sign(token: string) { return createHmac('sha256', secret()).update(token).digest('hex'); }
function unpack(value: string | undefined): string | null {
  if (!value) return null;
  const [token, mac, extra] = value.split('.');
  if (extra || !/^[a-f0-9]{64}$/.test(token ?? '') || !/^[a-f0-9]{64}$/.test(mac ?? '')) return null;
  const a = Buffer.from(mac, 'hex'), b = Buffer.from(sign(token), 'hex');
  return timingSafeEqual(a,b) ? token : null;
}
async function passwordHash(password: string, salt = randomBytes(16).toString('hex')) {
  const hash = await scrypt(password, salt, 64) as Buffer;
  return `${salt}:${hash.toString('hex')}`;
}
async function matches(password: string, stored: string) {
  const [salt, hash] = stored.split(':');
  if (!/^[a-f0-9]{32}$/.test(salt ?? '') || !/^[a-f0-9]{128}$/.test(hash ?? '')) return false;
  const calculated = (await passwordHash(password, salt)).split(':')[1];
  return timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(calculated, 'hex'));
}
export class AuthError extends Error { constructor(public status: number, message: string) { super(message); } }
export async function register(db: Database, email: string, password: string) {
  const input = credentialsSchema.parse({ email, password });
  const hash = await passwordHash(input.password);
  try {
    const [user] = await db.insert(users).values({ id: randomUUID(), email: input.email, passwordHash: hash }).returning({ id: users.id, email: users.email });
    return user;
  } catch (err) {
    if ((err as { code?: string }).code === '23505' || (err as { cause?: { code?: string } }).cause?.code === '23505') throw new AuthError(409, 'Email already registered');
    throw err;
  }
}
export async function login(db: Database, email: string, password: string) {
  const input = credentialsSchema.parse({ email, password });
  const [user] = await db.select().from(users).where(eq(users.email, input.email));
  // Perform scrypt even for unknown users to avoid a cheap account oracle.
  const ok = await matches(input.password, user?.passwordHash ?? '00000000000000000000000000000000:' + '00'.repeat(64));
  if (!user || !ok) throw new AuthError(401, 'Invalid email or password');
  const token = randomBytes(32).toString('hex');
  await db.insert(sessions).values({ id: digest(token), userId: user.id, expiresAt: new Date(Date.now() + TTL * 1000) });
  return { cookie: `${token}.${sign(token)}`, user: { id: user.id, email: user.email } };
}
export async function getSession(db: Database, cookie: string | undefined) {
  const token = unpack(cookie); if (!token) return null;
  const [row] = await db.select({ id: users.id, email: users.email, expiresAt: sessions.expiresAt }).from(sessions).innerJoin(users, eq(users.id, sessions.userId)).where(eq(sessions.id, digest(token)));
  return row && row.expiresAt.getTime() > Date.now() ? { id: row.id, email: row.email } : null;
}
export async function logout(db: Database, cookie: string | undefined) {
  const token = unpack(cookie); if (token) await db.delete(sessions).where(eq(sessions.id, digest(token)));
}
export const cookieOptions = { httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', path: '/', maxAge: TTL };
