import { count, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { users } from './schema.ts';

const DEFAULT_OWNER_EMAIL = 'gsgsgokul2000@gmail.com';

function isConfiguredOwnerEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  if (normalized === DEFAULT_OWNER_EMAIL) return true;
  const envEmails = (process.env['OWNER_EMAILS'] ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return envEmails.includes(normalized);
}

export async function getOrCreateUser(uid: string, email: string, name: string) {
  try {
    const existing = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    if (existing.length > 0) {
      const current = existing[0];
      const shouldBeOwner = current.role === 'owner' || isConfiguredOwnerEmail(email);
      const nextRole = shouldBeOwner ? 'owner' : current.role;
      if (current.email !== email || current.role !== nextRole) {
        const updated = await db
          .update(users)
          .set({ email, role: nextRole })
          .where(eq(users.id, current.id))
          .returning();
        return updated[0];
      }
      return current;
    }

    const totalUsersResult = await db.select({ value: count() }).from(users);
    const isFirstUser = Number(totalUsersResult[0]?.value ?? 0) === 0;
    const hasExplicitOwnerEmails = Boolean(process.env['OWNER_EMAILS']?.trim());
    const role =
      isConfiguredOwnerEmail(email) || (!hasExplicitOwnerEmails && isFirstUser)
        ? 'owner'
        : 'customer';

    const inserted = await db
      .insert(users)
      .values({
        uid,
        email,
        name: name || email.split('@')[0] || 'Bakery Guest',
        role,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email },
      })
      .returning();

    return inserted[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Unable to load user profile. Please try again.', { cause: error });
  }
}
