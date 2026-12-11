import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { ensureSeeded } from '../db/seed.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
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

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sign in required to access this resource.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication token is empty.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    await ensureSeeded();
    req.user = decoded;
    req.dbUser = await getOrCreateUser(
      decoded.uid,
      decoded.email ?? '',
      decoded.name ?? decoded.email?.split('@')[0] ?? 'Guest',
    );
    next();
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
  }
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
