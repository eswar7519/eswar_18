import type { Request, Response, NextFunction } from 'express';
import { eq, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { auditLogs, customers, users } from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';

export type UserRole = 'customer' | 'agent' | 'admin';

export interface AuthenticatedUser {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  role: UserRole;
  avatarUrl: string | null;
  isActive: boolean;
  customerId: number | null;
}

export interface AuthRequest extends Request {
  authUser?: AuthenticatedUser;
}

const INITIAL_ADMIN_EMAIL = (process.env['INITIAL_ADMIN_EMAIL'] || 'eswarsaimuggu18@gmail.com').toLowerCase();

export async function logAuditEvent(params: {
  actorUserId?: number | null;
  actorEmail: string;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId: string;
  status?: 'success' | 'denied' | 'failed';
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
}): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      actorUserId: params.actorUserId ?? null,
      actorEmail: params.actorEmail,
      actorRole: params.actorRole,
      action: params.action,
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      status: params.status ?? 'success',
      metadata: params.metadata ?? {},
      ipAddress: params.ipAddress ?? null,
    });
  } catch (err) {
    console.error('Failed to write audit log:', err);
  }
}

export async function syncFirebaseUser(params: {
  uid: string;
  email: string;
  fullName: string;
  avatarUrl?: string | null;
}): Promise<AuthenticatedUser> {
  const email = params.email.toLowerCase().trim();

  // Check if user already exists
  const existing = await db.select().from(users).where(eq(users.uid, params.uid)).limit(1);

  let userRecord = existing[0];
  if (!userRecord) {
    // Check if an account with the same email exists (e.g. invited agent/admin)
    const byEmail = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (byEmail[0]) {
      const updated = await db
        .update(users)
        .set({
          uid: params.uid,
          fullName: params.fullName || byEmail[0].fullName,
          avatarUrl: params.avatarUrl ?? byEmail[0].avatarUrl,
          updatedAt: new Date(),
        })
        .where(eq(users.id, byEmail[0].id))
        .returning();
      userRecord = updated[0];
    } else {
      // Determine initial role: workspace owner email or very first user in system becomes admin
      const countRes = await db.select({ count: sql<number>`count(*)::int` }).from(users);
      const isInitialAdmin = email === INITIAL_ADMIN_EMAIL || (countRes[0]?.count ?? 0) === 0;
      const role: UserRole = isInitialAdmin ? 'admin' : 'customer';

      const inserted = await db
        .insert(users)
        .values({
          uid: params.uid,
          email,
          fullName: params.fullName || email.split('@')[0],
          role,
          avatarUrl: params.avatarUrl ?? null,
          isActive: true,
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: {
            email,
            updatedAt: new Date(),
          },
        })
        .returning();
      userRecord = inserted[0];
    }
  } else {
    // Update profile metadata without overwriting role
    const updated = await db
      .update(users)
      .set({
        email,
        fullName: params.fullName || userRecord.fullName,
        avatarUrl: params.avatarUrl ?? userRecord.avatarUrl,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userRecord.id))
      .returning();
    userRecord = updated[0];
  }

  // Ensure a matching customer profile exists when role is customer
  const linkedCustomer = await db
    .select({ id: customers.id })
    .from(customers)
    .where(eq(customers.userId, userRecord.id))
    .limit(1);

  let customerId: number | null = linkedCustomer[0]?.id ?? null;
  if (!customerId && userRecord.role === 'customer') {
    const existingCustByEmail = await db
      .select({ id: customers.id })
      .from(customers)
      .where(eq(customers.email, userRecord.email))
      .limit(1);
    if (existingCustByEmail[0]) {
      await db
        .update(customers)
        .set({ userId: userRecord.id })
        .where(eq(customers.id, existingCustByEmail[0].id));
      customerId = existingCustByEmail[0].id;
    } else {
      const code = `CUS-${String(1000 + userRecord.id)}`;
      const createdCust = await db
        .insert(customers)
        .values({
          userId: userRecord.id,
          customerCode: code,
          name: userRecord.fullName,
          email: userRecord.email,
          tier: 'standard',
          avatarUrl: userRecord.avatarUrl,
        })
        .returning({ id: customers.id });
      customerId = createdCust[0].id;
    }
  }

  return {
    id: userRecord.id,
    uid: userRecord.uid,
    email: userRecord.email,
    fullName: userRecord.fullName,
    role: userRecord.role as UserRole,
    avatarUrl: userRecord.avatarUrl,
    isActive: userRecord.isActive,
    customerId,
  };
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing bearer token.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty bearer token.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const authUser = await syncFirebaseUser({
      uid: decoded.uid,
      email: decoded.email ?? `${decoded.uid}@unknown.local`,
      fullName: (decoded.name as string | undefined) ?? decoded.email?.split('@')[0] ?? 'User',
      avatarUrl: (decoded.picture as string | undefined) ?? null,
    });
    if (!authUser.isActive) {
      res.status(403).json({ error: 'Account is disabled. Contact your administrator.' });
      return;
    }
    req.authUser = authUser;
    next();
  } catch (error) {
    console.error('Auth verification error:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid or expired session token.' });
  }
};

export function requireRole(allowedRoles: UserRole[]) {
  return async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      await logAuditEvent({
        actorUserId: req.authUser.id,
        actorEmail: req.authUser.email,
        actorRole: req.authUser.role,
        action: 'rbac.access_denied',
        resourceType: 'endpoint',
        resourceId: `${req.method} ${req.path}`,
        status: 'denied',
        metadata: { requiredRoles: allowedRoles },
        ipAddress: req.ip ?? null,
      });
      res.status(403).json({
        error: `Forbidden: Requires one of [${allowedRoles.join(', ')}] permissions.`,
      });
      return;
    }
    next();
  };
}
