import crypto from 'node:crypto';
import { eq, and, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  approvalEvents,
  approvalRequests,
  conversations,
  customers,
  messages,
  notifications,
  orders,
  supportAgents,
  supportTickets,
  users,
} from '../db/schema.ts';
import { logAuditEvent, type AuthenticatedUser } from '../middleware/auth.ts';

export type ApprovalActionType =
  | 'order_cancellation'
  | 'refund'
  | 'return_approval'
  | 'address_change'
  | 'payment_adjustment'
  | 'compensation_discount';

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export function computeRiskLevel(actionType: ApprovalActionType, amountCents: number): RiskLevel {
  if (actionType === 'payment_adjustment' || amountCents >= 50000) return 'critical';
  if (amountCents >= 20000 || actionType === 'refund' || actionType === 'order_cancellation') {
    return amountCents >= 20000 ? 'high' : 'medium';
  }
  if (actionType === 'address_change' || actionType === 'return_approval') return 'medium';
  return 'low';
}

export async function createApprovalRequest(params: {
  customerId: number;
  orderId?: number | null;
  conversationId?: number | null;
  ticketId?: number | null;
  actionType: ApprovalActionType;
  originalMessage: string;
  aiRecommendation: string;
  proposedResponse: string;
  proposedPayload: Record<string, unknown>;
  amountCents?: number;
  actorType?: 'ai' | 'agent' | 'admin' | 'customer' | 'system';
  actorUserId?: number | null;
  idempotencyKey?: string;
}) {
  const amountCents = Math.max(0, Math.round(params.amountCents ?? 0));
  const riskLevel = computeRiskLevel(params.actionType, amountCents);

  // Deduplicate active pending requests for same customer + order + actionType
  if (params.orderId) {
    const existingPending = await db
      .select()
      .from(approvalRequests)
      .where(
        and(
          eq(approvalRequests.customerId, params.customerId),
          eq(approvalRequests.orderId, params.orderId),
          eq(approvalRequests.actionType, params.actionType),
          eq(approvalRequests.status, 'pending'),
        ),
      )
      .limit(1);

    if (existingPending[0]) {
      return { request: existingPending[0], deduplicated: true };
    }
  }

  const idemKey =
    params.idempotencyKey ||
    crypto
      .createHash('sha256')
      .update(
        `${params.customerId}:${params.orderId ?? 'none'}:${params.actionType}:${amountCents}:${params.originalMessage.slice(0, 120)}`,
      )
      .digest('hex');

  const existingByKey = await db
    .select()
    .from(approvalRequests)
    .where(eq(approvalRequests.idempotencyKey, idemKey))
    .limit(1);

  if (existingByKey[0]) {
    return { request: existingByKey[0], deduplicated: true };
  }

  const requestCode = `APR-${Math.floor(3000 + Math.random() * 6999)}-${Date.now().toString().slice(-3)}`;

  const [created] = await db
    .insert(approvalRequests)
    .values({
      requestCode,
      idempotencyKey: idemKey,
      customerId: params.customerId,
      orderId: params.orderId ?? null,
      conversationId: params.conversationId ?? null,
      ticketId: params.ticketId ?? null,
      actionType: params.actionType,
      originalMessage: params.originalMessage,
      aiRecommendation: params.aiRecommendation,
      proposedResponse: params.proposedResponse,
      proposedPayload: params.proposedPayload,
      amountCents,
      riskLevel,
      status: 'pending',
      version: 1,
    })
    .returning();

  await db.insert(approvalEvents).values({
    approvalRequestId: created.id,
    actorUserId: params.actorUserId ?? null,
    actorType: params.actorType ?? 'ai',
    eventType: 'created',
    details: {
      actionType: params.actionType,
      amountCents,
      riskLevel,
      orderId: params.orderId ?? null,
    },
  });

  if (params.conversationId) {
    await db
      .update(conversations)
      .set({ status: 'awaiting_approval', updatedAt: new Date() })
      .where(eq(conversations.id, params.conversationId));
  }

  if (params.ticketId) {
    await db
      .update(supportTickets)
      .set({ status: 'pending_approval', updatedAt: new Date() })
      .where(eq(supportTickets.id, params.ticketId));
  }

  // Notify agents and admins
  await db.insert(notifications).values({
    recipientRole: 'agent',
    title: `Approval needed: ${params.actionType.replace(/_/g, ' ')}`,
    body: `${requestCode} (${riskLevel} risk)${amountCents > 0 ? ` — $${(amountCents / 100).toFixed(2)}` : ''}`,
    type: 'approval_needed',
    entityType: 'approval_request',
    entityId: created.id,
  });

  await db.insert(notifications).values({
    recipientRole: 'admin',
    title: `Approval needed: ${params.actionType.replace(/_/g, ' ')}`,
    body: `${requestCode} (${riskLevel} risk)${amountCents > 0 ? ` — $${(amountCents / 100).toFixed(2)}` : ''}`,
    type: 'approval_needed',
    entityType: 'approval_request',
    entityId: created.id,
  });

  await logAuditEvent({
    actorUserId: params.actorUserId ?? null,
    actorEmail: params.actorType === 'ai' ? 'ai-agent@cleardesk.internal' : 'system',
    actorRole: params.actorType ?? 'ai',
    action: 'approval.created',
    resourceType: 'approval_request',
    resourceId: created.requestCode,
    status: 'success',
    metadata: { actionType: params.actionType, amountCents, riskLevel, orderId: params.orderId ?? null },
  });

  return { request: created, deduplicated: false };
}

export interface ApprovalValidationResult {
  valid: boolean;
  reason?: string;
}

export function validateActionAgainstOrder(
  actionType: ApprovalActionType,
  order: {
    status: string;
    subtotalCents: number;
    refundedCents: number;
    customerId: number;
  } | null,
  customerId: number,
  amountCents: number,
  proposedPayload: Record<string, unknown>,
): ApprovalValidationResult {
  if (actionType === 'compensation_discount') {
    if (amountCents <= 0 || amountCents > 50000) {
      return { valid: false, reason: 'Compensation amount must be between $0.01 and $500.00.' };
    }
    return { valid: true };
  }

  if (!order) {
    return { valid: false, reason: 'A valid order is required for this action.' };
  }
  if (order.customerId !== customerId) {
    return { valid: false, reason: 'Order ownership verification failed.' };
  }

  if (actionType === 'order_cancellation') {
    if (['cancelled', 'refunded', 'delivered'].includes(order.status)) {
      return {
        valid: false,
        reason: `Order cannot be cancelled because its current status is "${order.status}".`,
      };
    }
    return { valid: true };
  }

  if (actionType === 'refund' || actionType === 'payment_adjustment') {
    const remainingCents = order.subtotalCents - order.refundedCents;
    if (amountCents <= 0) {
      return { valid: false, reason: 'Refund/adjustment amount must be greater than zero.' };
    }
    if (remainingCents <= 0) {
      return { valid: false, reason: 'Order has already been fully refunded.' };
    }
    if (amountCents > remainingCents) {
      return {
        valid: false,
        reason: `Requested amount ($${(amountCents / 100).toFixed(2)}) exceeds remaining refundable balance ($${(remainingCents / 100).toFixed(2)}).`,
      };
    }
    return { valid: true };
  }

  if (actionType === 'return_approval') {
    if (['cancelled', 'refunded'].includes(order.status)) {
      return { valid: false, reason: `Cannot approve return for a "${order.status}" order.` };
    }
    return { valid: true };
  }

  if (actionType === 'address_change') {
    if (['delivered', 'cancelled', 'refunded'].includes(order.status)) {
      return { valid: false, reason: `Shipping address cannot be changed for a "${order.status}" order.` };
    }
    const newAddress = String(proposedPayload['newAddress'] ?? '').trim();
    if (newAddress.length < 8) {
      return { valid: false, reason: 'A complete new shipping address is required.' };
    }
    return { valid: true };
  }

  return { valid: false, reason: `Unsupported action type: ${actionType}` };
}

export class ApprovalConflictError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 409) {
    super(message);
    this.statusCode = statusCode;
  }
}

export async function processApprovalDecision(params: {
  approvalId: number;
  actor: AuthenticatedUser;
  decision: 'approve' | 'reject' | 'edit_and_approve' | 'request_info';
  decisionNote?: string;
  editedResponse?: string;
  editedAmountCents?: number;
  editedPayload?: Record<string, unknown>;
  ipAddress?: string | null;
}) {
  if (!['admin', 'agent'].includes(params.actor.role)) {
    throw new ApprovalConflictError('Forbidden: Only support agents or administrators can decide approvals.', 403);
  }

  return await db.transaction(async (tx) => {
    // Row-level lock to guarantee atomic, duplicate-safe approval decisions
    const lockRes = await tx.execute(
      sql`SELECT id FROM approval_requests WHERE id = ${params.approvalId} FOR UPDATE`,
    );
    if (!lockRes.rows.length) {
      throw new ApprovalConflictError('Approval request not found.', 404);
    }

    const [reqRow] = await tx
      .select()
      .from(approvalRequests)
      .where(eq(approvalRequests.id, params.approvalId))
      .limit(1);

    if (!reqRow) {
      throw new ApprovalConflictError('Approval request not found.', 404);
    }

    // Prevent duplicate execution or re-deciding finalized requests
    if (['approved', 'rejected'].includes(reqRow.status)) {
      await tx.insert(approvalEvents).values({
        approvalRequestId: reqRow.id,
        actorUserId: params.actor.id,
        actorType: params.actor.role,
        eventType: 'duplicate_blocked',
        details: { attemptedDecision: params.decision, currentStatus: reqRow.status },
      });
      await logAuditEvent({
        actorUserId: params.actor.id,
        actorEmail: params.actor.email,
        actorRole: params.actor.role,
        action: 'approval.duplicate_blocked',
        resourceType: 'approval_request',
        resourceId: reqRow.requestCode,
        status: 'denied',
        metadata: { currentStatus: reqRow.status, attemptedDecision: params.decision },
        ipAddress: params.ipAddress ?? null,
      });
      throw new ApprovalConflictError(
        `Request ${reqRow.requestCode} has already been ${reqRow.status} and cannot be processed again.`,
        409,
      );
    }

    const finalResponse = (params.editedResponse ?? reqRow.proposedResponse).trim();
    const finalAmountCents =
      params.editedAmountCents !== undefined
        ? Math.max(0, Math.round(params.editedAmountCents))
        : reqRow.amountCents;
    const finalPayload = {
      ...(reqRow.proposedPayload ?? {}),
      ...(params.editedPayload ?? {}),
    };

    // Handle "request_info"
    if (params.decision === 'request_info') {
      const infoMessage =
        params.decisionNote?.trim() ||
        'Our support team needs a bit more detail before completing your request. Could you please reply with additional verification details?';

      const [updated] = await tx
        .update(approvalRequests)
        .set({
          status: 'info_requested',
          decisionNote: infoMessage,
          reviewedByUserId: params.actor.id,
          reviewedAt: new Date(),
          version: reqRow.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(approvalRequests.id, reqRow.id))
        .returning();

      await tx.insert(approvalEvents).values({
        approvalRequestId: reqRow.id,
        actorUserId: params.actor.id,
        actorType: params.actor.role,
        eventType: 'info_requested',
        details: { note: infoMessage },
      });

      if (reqRow.conversationId) {
        await tx.insert(messages).values({
          conversationId: reqRow.conversationId,
          senderType: 'agent',
          senderUserId: params.actor.id,
          content: infoMessage,
          approvalRequestId: reqRow.id,
        });
        await tx
          .update(conversations)
          .set({ status: 'open', lastMessageAt: new Date(), updatedAt: new Date() })
          .where(eq(conversations.id, reqRow.conversationId));
      }

      await logAuditEvent({
        actorUserId: params.actor.id,
        actorEmail: params.actor.email,
        actorRole: params.actor.role,
        action: 'approval.info_requested',
        resourceType: 'approval_request',
        resourceId: reqRow.requestCode,
        status: 'success',
        metadata: { note: infoMessage },
        ipAddress: params.ipAddress ?? null,
      });

      return updated;
    }

    // Handle "reject"
    if (params.decision === 'reject') {
      const rejectMsg =
        params.editedResponse?.trim() ||
        `We reviewed your ${reqRow.actionType.replace(/_/g, ' ')} request (${reqRow.requestCode}), and unfortunately we are unable to approve it at this time.${params.decisionNote ? ` Reason: ${params.decisionNote}` : ''}`;

      const [updated] = await tx
        .update(approvalRequests)
        .set({
          status: 'rejected',
          decisionNote: params.decisionNote ?? 'Rejected by reviewer.',
          proposedResponse: rejectMsg,
          reviewedByUserId: params.actor.id,
          reviewedAt: new Date(),
          version: reqRow.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(approvalRequests.id, reqRow.id))
        .returning();

      await tx.insert(approvalEvents).values({
        approvalRequestId: reqRow.id,
        actorUserId: params.actor.id,
        actorType: params.actor.role,
        eventType: 'rejected',
        details: { decisionNote: params.decisionNote ?? null },
      });

      if (reqRow.conversationId) {
        await tx.insert(messages).values({
          conversationId: reqRow.conversationId,
          senderType: 'agent',
          senderUserId: params.actor.id,
          content: rejectMsg,
          approvalRequestId: reqRow.id,
        });
        await tx
          .update(conversations)
          .set({ status: 'open', lastMessageAt: new Date(), updatedAt: new Date() })
          .where(eq(conversations.id, reqRow.conversationId));
      }

      if (reqRow.ticketId) {
        await tx
          .update(supportTickets)
          .set({ status: 'in_progress', updatedAt: new Date() })
          .where(eq(supportTickets.id, reqRow.ticketId));
      }

      // Notify customer user if linked
      const [cust] = await tx
        .select()
        .from(customers)
        .where(eq(customers.id, reqRow.customerId))
        .limit(1);
      if (cust?.userId) {
        await tx.insert(notifications).values({
          recipientUserId: cust.userId,
          title: `Request ${reqRow.requestCode} declined`,
          body: rejectMsg.slice(0, 180),
          type: 'approval_resolved',
          entityType: 'approval_request',
          entityId: reqRow.id,
        });
      }

      await logAuditEvent({
        actorUserId: params.actor.id,
        actorEmail: params.actor.email,
        actorRole: params.actor.role,
        action: 'approval.rejected',
        resourceType: 'approval_request',
        resourceId: reqRow.requestCode,
        status: 'success',
        metadata: { decisionNote: params.decisionNote ?? null },
        ipAddress: params.ipAddress ?? null,
      });

      return updated;
    }

    // Handle "approve" or "edit_and_approve"
    // Enforce agent approval spending cap (admins have no cap)
    if (params.actor.role === 'agent' && finalAmountCents > 0) {
      const [agentRow] = await tx
        .select()
        .from(supportAgents)
        .where(eq(supportAgents.userId, params.actor.id))
        .limit(1);
      const maxCap = agentRow?.maxApprovalCents ?? 50000;
      if (finalAmountCents > maxCap) {
        await logAuditEvent({
          actorUserId: params.actor.id,
          actorEmail: params.actor.email,
          actorRole: params.actor.role,
          action: 'approval.limit_exceeded',
          resourceType: 'approval_request',
          resourceId: reqRow.requestCode,
          status: 'denied',
          metadata: { requestedCents: finalAmountCents, maxApprovalCents: maxCap },
          ipAddress: params.ipAddress ?? null,
        });
        throw new ApprovalConflictError(
          `Amount ($${(finalAmountCents / 100).toFixed(2)}) exceeds your agent approval limit ($${(maxCap / 100).toFixed(2)}). An administrator must approve this request.`,
          403,
        );
      }
    }

    if (params.decision === 'edit_and_approve') {
      await tx.insert(approvalEvents).values({
        approvalRequestId: reqRow.id,
        actorUserId: params.actor.id,
        actorType: params.actor.role,
        eventType: 'edited',
        details: {
          previousAmountCents: reqRow.amountCents,
          newAmountCents: finalAmountCents,
          responseEdited: finalResponse !== reqRow.proposedResponse,
        },
      });
    }

    // Lock linked order row if present
    let orderRow: typeof orders.$inferSelect | null = null;
    if (reqRow.orderId) {
      await tx.execute(sql`SELECT id FROM orders WHERE id = ${reqRow.orderId} FOR UPDATE`);
      const fetchedOrders = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, reqRow.orderId))
        .limit(1);
      orderRow = fetchedOrders[0] ?? null;
    }

    // Re-validate business rules independently inside the transaction
    const validation = validateActionAgainstOrder(
      reqRow.actionType as ApprovalActionType,
      orderRow,
      reqRow.customerId,
      finalAmountCents,
      finalPayload,
    );

    if (!validation.valid) {
      const [failedRow] = await tx
        .update(approvalRequests)
        .set({
          status: 'failed',
          decisionNote: params.decisionNote ?? validation.reason ?? 'Execution validation failed.',
          executionResult: { ok: false, error: validation.reason },
          reviewedByUserId: params.actor.id,
          reviewedAt: new Date(),
          version: reqRow.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(approvalRequests.id, reqRow.id))
        .returning();

      await tx.insert(approvalEvents).values({
        approvalRequestId: reqRow.id,
        actorUserId: params.actor.id,
        actorType: 'system',
        eventType: 'execution_failed',
        details: { error: validation.reason },
      });

      await logAuditEvent({
        actorUserId: params.actor.id,
        actorEmail: params.actor.email,
        actorRole: params.actor.role,
        action: 'approval.execution_failed',
        resourceType: 'approval_request',
        resourceId: reqRow.requestCode,
        status: 'failed',
        metadata: { reason: validation.reason },
        ipAddress: params.ipAddress ?? null,
      });

      throw new ApprovalConflictError(validation.reason || 'Approval validation failed.', 422);
    }

    // Execute authorized action
    await tx.insert(approvalEvents).values({
      approvalRequestId: reqRow.id,
      actorUserId: params.actor.id,
      actorType: 'system',
      eventType: 'execution_started',
      details: { actionType: reqRow.actionType, orderId: orderRow?.id ?? null, amountCents: finalAmountCents },
    });

    let executionResult: Record<string, unknown> = { ok: true, actionType: reqRow.actionType };

    if (reqRow.actionType === 'order_cancellation' && orderRow) {
      await tx
        .update(orders)
        .set({
          status: 'cancelled',
          paymentStatus: 'voided',
          notes: `${orderRow.notes ? orderRow.notes + ' | ' : ''}Cancelled via ${reqRow.requestCode}`,
          updatedAt: new Date(),
        })
        .where(eq(orders.id, orderRow.id));
      executionResult = { ok: true, orderNumber: orderRow.orderNumber, newStatus: 'cancelled' };
    } else if ((reqRow.actionType === 'refund' || reqRow.actionType === 'payment_adjustment') && orderRow) {
      const nextRefunded = orderRow.refundedCents + finalAmountCents;
      const isFull = nextRefunded >= orderRow.subtotalCents;
      const newStatus = isFull ? 'refunded' : 'partially_refunded';
      const newPaymentStatus = isFull ? 'refunded' : 'partially_refunded';
      await tx
        .update(orders)
        .set({
          status: newStatus,
          paymentStatus: newPaymentStatus,
          refundedCents: nextRefunded,
          notes: `${orderRow.notes ? orderRow.notes + ' | ' : ''}Refund $${(finalAmountCents / 100).toFixed(2)} via ${reqRow.requestCode}`,
          updatedAt: new Date(),
        })
        .where(eq(orders.id, orderRow.id));
      executionResult = {
        ok: true,
        orderNumber: orderRow.orderNumber,
        refundedAmountCents: finalAmountCents,
        totalRefundedCents: nextRefunded,
        newStatus,
        referenceId: `REF-${Date.now().toString().slice(-6)}`,
      };
    } else if (reqRow.actionType === 'return_approval' && orderRow) {
      const rmaCode = `RMA-${Math.floor(10000 + Math.random() * 89999)}`;
      await tx
        .update(orders)
        .set({
          status: 'return_requested',
          notes: `${orderRow.notes ? orderRow.notes + ' | ' : ''}Return approved (${rmaCode}) via ${reqRow.requestCode}`,
          updatedAt: new Date(),
        })
        .where(eq(orders.id, orderRow.id));
      executionResult = { ok: true, orderNumber: orderRow.orderNumber, rmaCode, newStatus: 'return_requested' };
    } else if (reqRow.actionType === 'address_change' && orderRow) {
      const newAddress = String(finalPayload['newAddress']).trim();
      await tx
        .update(orders)
        .set({
          shippingAddress: newAddress,
          notes: `${orderRow.notes ? orderRow.notes + ' | ' : ''}Address updated via ${reqRow.requestCode}`,
          updatedAt: new Date(),
        })
        .where(eq(orders.id, orderRow.id));
      executionResult = { ok: true, orderNumber: orderRow.orderNumber, newAddress };
    } else if (reqRow.actionType === 'compensation_discount') {
      const voucherCode = `CARE-${Math.floor(1000 + Math.random() * 8999)}`;
      executionResult = {
        ok: true,
        voucherCode,
        amountCents: finalAmountCents,
        expiresInDays: 90,
      };
    }

    const now = new Date();
    const [updated] = await tx
      .update(approvalRequests)
      .set({
        status: 'approved',
        amountCents: finalAmountCents,
        proposedResponse: finalResponse,
        proposedPayload: finalPayload,
        decisionNote: params.decisionNote ?? 'Approved and executed.',
        executionResult,
        reviewedByUserId: params.actor.id,
        reviewedAt: now,
        executedAt: now,
        version: reqRow.version + 1,
        updatedAt: now,
      })
      .where(eq(approvalRequests.id, reqRow.id))
      .returning();

    await tx.insert(approvalEvents).values({
      approvalRequestId: reqRow.id,
      actorUserId: params.actor.id,
      actorType: params.actor.role,
      eventType: 'approved',
      details: { decisionNote: params.decisionNote ?? null, edited: params.decision === 'edit_and_approve' },
    });

    await tx.insert(approvalEvents).values({
      approvalRequestId: reqRow.id,
      actorUserId: params.actor.id,
      actorType: 'system',
      eventType: 'execution_succeeded',
      details: executionResult,
    });

    // Update handled count for agent if applicable
    await tx
      .update(supportAgents)
      .set({ handledCount: sql`${supportAgents.handledCount} + 1`, updatedAt: now })
      .where(eq(supportAgents.userId, params.actor.id));

    // Deliver confirmation message in customer conversation
    if (reqRow.conversationId) {
      await tx.insert(messages).values({
        conversationId: reqRow.conversationId,
        senderType: 'agent',
        senderUserId: params.actor.id,
        content: finalResponse,
        approvalRequestId: reqRow.id,
      });
      await tx
        .update(conversations)
        .set({ status: 'resolved', lastMessageAt: now, updatedAt: now })
        .where(eq(conversations.id, reqRow.conversationId));
    }

    if (reqRow.ticketId) {
      await tx
        .update(supportTickets)
        .set({ status: 'resolved', updatedAt: now })
        .where(eq(supportTickets.id, reqRow.ticketId));
    }

    // Notify customer if linked
    const [cust] = await tx
      .select()
      .from(customers)
      .where(eq(customers.id, reqRow.customerId))
      .limit(1);
    if (cust?.userId) {
      await tx.insert(notifications).values({
        recipientUserId: cust.userId,
        title: `Request ${reqRow.requestCode} approved`,
        body: finalResponse.slice(0, 180),
        type: 'approval_resolved',
        entityType: 'approval_request',
        entityId: reqRow.id,
      });
    }

    await logAuditEvent({
      actorUserId: params.actor.id,
      actorEmail: params.actor.email,
      actorRole: params.actor.role,
      action: params.decision === 'edit_and_approve' ? 'approval.edited_and_approved' : 'approval.approved',
      resourceType: 'approval_request',
      resourceId: reqRow.requestCode,
      status: 'success',
      metadata: { executionResult, amountCents: finalAmountCents },
      ipAddress: params.ipAddress ?? null,
    });

    return updated;
  });
}

export async function getEnrichedApprovals(filterStatus?: string) {
  const allApprovals = filterStatus && filterStatus !== 'all'
    ? await db
        .select()
        .from(approvalRequests)
        .where(eq(approvalRequests.status, filterStatus))
        .orderBy(sql`${approvalRequests.createdAt} DESC`)
    : await db
        .select()
        .from(approvalRequests)
        .orderBy(sql`${approvalRequests.createdAt} DESC`);

  const allCustomers = await db.select().from(customers);
  const allOrders = await db.select().from(orders);
  const allUsers = await db.select({ id: users.id, fullName: users.fullName, email: users.email, role: users.role }).from(users);

  const custMap = new Map(allCustomers.map((c) => [c.id, c]));
  const orderMap = new Map(allOrders.map((o) => [o.id, o]));
  const userMap = new Map(allUsers.map((u) => [u.id, u]));

  return allApprovals.map((a) => ({
    ...a,
    customer: custMap.get(a.customerId) ?? null,
    order: a.orderId ? orderMap.get(a.orderId) ?? null : null,
    reviewer: a.reviewedByUserId ? userMap.get(a.reviewedByUserId) ?? null : null,
  }));
}
