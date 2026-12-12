import { and, eq } from 'drizzle-orm';
import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';
import { ensureSeeded } from '../db/seed.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import {
  parseCookieHeader,
  SESSION_COOKIE_NAME,
  SESSION_RENEW_THRESHOLD_MS,
  setSessionCookie,
  verifySessionToken,
} from '../lib/session.ts';
import { getOrCreateUser } from '../db/users.ts';

export interface AppUserRecord {
  id: number;
  uid: string;
  name: string;
  phone: string | null;
  email: string;
  role: string;
}

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  dbUser?: AppUserRecord;
}

export async function authenticateWithFirebaseToken(
  token: string,
): Promise<{ decoded: DecodedIdToken; dbUser: AppUserRecord }> {
  const decoded = await adminAuth.verifyIdToken(token);
  await ensureSeeded();
  const dbUser = await getOrCreateUser(
    decoded.uid,
    decoded.email ?? '',
    decoded.name ?? decoded.email?.split('@')[0] ?? 'Guest',
  );
  return { decoded, dbUser };
}

export async function authenticateBySessionCookie(
  cookieHeader: string | undefined,
  req?: Request,
  res?: Response,
): Promise<AppUserRecord | null> {
  const cookies = parseCookieHeader(cookieHeader);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  const session = verifySessionToken(rawToken);
  if (!session) return null;

  await ensureSeeded();
  const found = await db
    .select()
    .from(users)
    .where(and(eq(users.id, session.userId), eq(users.uid, session.uid)))
    .limit(1);
  if (found.length === 0) return null;

  const dbUser = await getOrCreateUser(found[0].uid, found[0].email, found[0].name);
  if (req && res && Date.now() - session.iat >= SESSION_RENEW_THRESHOLD_MS) {
    setSessionCookie(req, res, {
      userId: dbUser.id,
      uid: dbUser.uid,
      email: dbUser.email,
    });
  }
  return dbUser;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  const hasBearer = Boolean(authHeader && authHeader.startsWith('Bearer '));
  const token = hasBearer ? authHeader!.slice('Bearer '.length).trim() : '';

  if (token) {
    try {
      const { decoded, dbUser } = await authenticateWithFirebaseToken(token);
      req.user = decoded;
      req.dbUser = dbUser;

      // Keep first-party persistent cookie synchronized with active Firebase account
      const cookies = parseCookieHeader(req.headers.cookie);
      const existingCookie = verifySessionToken(cookies[SESSION_COOKIE_NAME]);
      if (
        !existingCookie ||
        existingCookie.uid !== dbUser.uid ||
        Date.now() - existingCookie.iat >= SESSION_RENEW_THRESHOLD_MS
      ) {
        setSessionCookie(req, res, {
          userId: dbUser.id,
          uid: dbUser.uid,
          email: dbUser.email,
        });
      }
      next();
      return;
    } catch (error) {
      console.error('Error verifying Firebase ID token:', error);
    }
  }

  try {
    const cookieUser = await authenticateBySessionCookie(req.headers.cookie, req, res);
    if (cookieUser) {
      req.dbUser = cookieUser;
      next();
      return;
    }
  } catch (error) {
    console.error('Error verifying session cookie:', error);
  }

  res.status(401).json({
    error: hasBearer
      ? 'Session expired or invalid. Please sign in again.'
      : 'Sign in required to access this resource.',
  });
};

export const requireOwner = (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): void => {
  if (!req.dbUser || req.dbUser.role !== 'owner') {
    res.status(403).json({ error: 'Owner access is required for this action.' });
    return;
  }
  next();
};
