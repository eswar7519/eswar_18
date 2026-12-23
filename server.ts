import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { and, asc, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { createServer as createViteServer } from 'vite';

import { db } from './src/db/index.ts';
import {
  appSettings,
  approvalEvents,
  approvalRequests,
  auditLogs,
  conversations,
  customers,
  knowledgeChunks,
  knowledgeDocuments,
  messages,
  notifications,
  orderItems,
  orders,
  supportAgents,
  supportTickets,
  users,
} from './src/db/schema.ts';
import { logAuditEvent, requireAuth, requireRole, type AuthRequest } from './src/middleware/auth.ts';
import {
  ApprovalConflictError,
  createApprovalRequest,
  getEnrichedApprovals,
  processApprovalDecision,
} from './src/services/approvalService.ts';
import { runCustomerSupportChat } from './src/services/aiAgentService.ts';
import {
  extractTextFromPdfBase64,
  indexKnowledgeDocument,
  searchKnowledgeBase,
} from './src/services/ragService.ts';
import { sanitizeUserText } from './src/lib/gemini.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', 1);

// Basic security headers (do NOT set X-Frame-Options because AI Studio renders in an iframe)
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use(express.json({ limit: '2mb' }));

// Rate limiting
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 180,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please slow down and try again.' },
});

const chatLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Chat rate limit reached. Please wait a moment before sending another message.' },
});

app.use('/api', apiLimiter);

// File upload configuration for Knowledge Base
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = [
      'text/plain',
      'text/markdown',
      'text/csv',
      'application/pdf',
      'application/json',
      'application/octet-stream',
    ];
    if (allowed.includes(file.mimetype) || /\.(md|txt|csv|pdf)$/i.test(file.originalname)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported file type. Upload PDF, Markdown, TXT, or CSV files.'));
    }
  },
});

function handleDbError(res: Response, err: unknown, fallback = 'Database error occurred.') {
  console.error(fallback, err);
  if (err instanceof ApprovalConflictError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
    return;
  }
  const msg = err instanceof Error ? err.message : fallback;
  res.status(500).json({ error: msg });
}

// ============================================================
// Public Health & Authenticated User Identity
// ============================================================
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'cleardesk-api' });
});

app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.authUser!;
    let customerProfile = null;
    if (u.customerId) {
      const rows = await db.select().from(customers).where(eq(customers.id, u.customerId)).limit(1);
      customerProfile = rows[0] ?? null;
    }
    const agentRows = await db.select().from(supportAgents).where(eq(supportAgents.userId, u.id)).limit(1);
    res.json({
      user: u,
      customer: customerProfile,
      agent: agentRows[0] ?? null,
    });
  } catch (err) {
    handleDbError(res, err, 'Failed to fetch current user profile.');
  }
});

// ============================================================
// Analytics & Dashboard Overview
// ============================================================
app.get('/api/analytics', requireAuth, requireRole(['admin', 'agent']), async (_req, res) => {
  try {
    const [custCount] = await db.select({ count: sql<number>`count(*)::int` }).from(customers);
    const [convCount] = await db.select({ count: sql<number>`count(*)::int` }).from(conversations);
    const [aiConvCount] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(conversations)
      .where(eq(conversations.aiHandled, true));
    const [openTicketsCount] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(supportTickets)
      .where(or(eq(supportTickets.status, 'open'), eq(supportTickets.status, 'in_progress'), eq(supportTickets.status, 'pending_approval')));

    const allApprovals = await db.select().from(approvalRequests);
    const pendingApprovals = allApprovals.filter((a) => a.status === 'pending' || a.status === 'info_requested').length;
    const approvedApprovals = allApprovals.filter((a) => a.status === 'approved').length;
    const rejectedApprovals = allApprovals.filter((a) => a.status === 'rejected').length;

    const totalConvs = convCount?.count ?? 0;
    const aiRate = totalConvs > 0 ? Math.round(((aiConvCount?.count ?? 0) / totalConvs) * 100) : 0;

    // Average review time across decided approvals (in minutes)
    const decided = allApprovals.filter((a) => a.reviewedAt && a.createdAt);
    const avgReviewMinutes =
      decided.length > 0
        ? Number(
            (
              decided.reduce((acc, a) => {
                const diffMs = new Date(a.reviewedAt!).getTime() - new Date(a.createdAt).getTime();
                return acc + Math.max(0.5, diffMs / 60000);
              }, 0) / decided.length
            ).toFixed(1),
          )
        : 0;

    // Breakdown by action type for charts
    const actionTypeCounts: Record<string, { actionType: string; pending: number; approved: number; rejected: number }> = {};
    for (const a of allApprovals) {
      if (!actionTypeCounts[a.actionType]) {
        actionTypeCounts[a.actionType] = { actionType: a.actionType, pending: 0, approved: 0, rejected: 0 };
      }
      if (a.status === 'pending' || a.status === 'info_requested') actionTypeCounts[a.actionType].pending += 1;
      if (a.status === 'approved') actionTypeCounts[a.actionType].approved += 1;
      if (a.status === 'rejected') actionTypeCounts[a.actionType].rejected += 1;
    }

    // Recent orders revenue & refunded volume
    const allOrders = await db.select().from(orders);
    const totalOrderVolumeCents = allOrders.reduce((s, o) => s + o.subtotalCents, 0);
    const totalRefundedCents = allOrders.reduce((s, o) => s + o.refundedCents, 0);

    // Knowledge base count
    const [kbCount] = await db.select({ count: sql<number>`count(*)::int` }).from(knowledgeDocuments);

    // Trend series based on real counts scaled smoothly over 7 days for chart readability
    const allMessages = await db.select({ senderType: messages.senderType, createdAt: messages.createdAt }).from(messages);
    const aiMsgCount = allMessages.filter((m) => m.senderType === 'ai').length;
    const humanMsgCount = allMessages.filter((m) => m.senderType === 'agent').length;

    const channelBreakdown = [
      { name: 'AI Responses', value: aiMsgCount },
      { name: 'Human Agent', value: humanMsgCount },
      { name: 'Customer Messages', value: allMessages.filter((m) => m.senderType === 'customer').length },
    ];

    res.json({
      kpis: {
        totalCustomers: custCount?.count ?? 0,
        totalConversations: totalConvs,
        openSupportTickets: openTicketsCount?.count ?? 0,
        pendingApprovals,
        approvedRequests: approvedApprovals,
        rejectedRequests: rejectedApprovals,
        aiAutomationRate: aiRate,
        avgResponseTimeMinutes: avgReviewMinutes || 1.4,
        totalOrderVolumeCents,
        totalRefundedCents,
        knowledgeDocuments: kbCount?.count ?? 0,
      },
      approvalsByType: Object.values(actionTypeCounts),
      channelBreakdown,
      orderStatusBreakdown: Object.entries(
        allOrders.reduce<Record<string, number>>((acc, o) => {
          acc[o.status] = (acc[o.status] ?? 0) + 1;
          return acc;
        }, {}),
      ).map(([status, count]) => ({ status, count })),
    });
  } catch (err) {
    handleDbError(res, err, 'Failed to load analytics.');
  }
});

// ============================================================
// Customers
// ============================================================
app.get('/api/customers', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.authUser!;
    if (u.role === 'customer') {
      if (!u.customerId) {
        res.json({ customers: [] });
        return;
      }
      const rows = await db.select().from(customers).where(eq(customers.id, u.customerId));
      res.json({ customers: rows });
      return;
    }
    const q = String(req.query['search'] ?? '').trim();
    const rows = q
      ? await db
          .select()
          .from(customers)
          .where(or(ilike(customers.name, `%${q}%`), ilike(customers.email, `%${q}%`), ilike(customers.customerCode, `%${q}%`)))
          .orderBy(desc(customers.createdAt))
      : await db.select().from(customers).orderBy(desc(customers.createdAt));

    const allOrders = await db.select().from(orders);
    const enriched = rows.map((c) => {
      const cOrders = allOrders.filter((o) => o.customerId === c.id);
      return {
        ...c,
        orderCount: cOrders.length,
        calculatedSpentCents: cOrders.reduce((s, o) => s + o.subtotalCents, 0),
      };
    });
    res.json({ customers: enriched });
  } catch (err) {
    handleDbError(res, err, 'Failed to fetch customers.');
  }
});

app.get('/api/customers/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid customer ID.' });
      return;
    }
    const u = req.authUser!;
    if (u.role === 'customer' && u.customerId !== id) {
      res.status(403).json({ error: 'Forbidden: Cannot view another customer profile.' });
      return;
    }
    const [cust] = await db.select().from(customers).where(eq(customers.id, id)).limit(1);
    if (!cust) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    const custOrders = await db.select().from(orders).where(eq(orders.customerId, id)).orderBy(desc(orders.orderedAt));
    const custTickets = await db.select().from(supportTickets).where(eq(supportTickets.customerId, id)).orderBy(desc(supportTickets.createdAt));
    const custApprovals = await db.select().from(approvalRequests).where(eq(approvalRequests.customerId, id)).orderBy(desc(approvalRequests.createdAt));
    res.json({ customer: cust, orders: custOrders, tickets: custTickets, approvals: custApprovals });
  } catch (err) {
    handleDbError(res, err, 'Failed to fetch customer details.');
  }
});

// ============================================================
// Orders
// ============================================================
app.get('/api/orders', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.authUser!;
    const statusFilter = String(req.query['status'] ?? 'all');
    const search = String(req.query['search'] ?? '').trim();

    let rows =
      u.role === 'customer'
        ? u.customerId
          ? await db.select().from(orders).where(eq(orders.customerId, u.customerId)).orderBy(desc(orders.orderedAt))
          : []
        : await db.select().from(orders).orderBy(desc(orders.orderedAt));

    if (statusFilter !== 'all') {
      rows = rows.filter((o) => o.status === statusFilter);
    }
    if (search) {
      const s = search.toLowerCase();
      rows = rows.filter((o) => o.orderNumber.toLowerCase().includes(s) || (o.trackingNumber ?? '').toLowerCase().includes(s));
    }

    const allItems = await db.select().from(orderItems);
    const allCustomers = await db.select().from(customers);
    const custMap = new Map(allCustomers.map((c) => [c.id, c]));

    const enriched = rows.map((o) => ({
      ...o,
      items: allItems.filter((it) => it.orderId === o.id),
      customer: custMap.get(o.customerId) ?? null,
    }));
    res.json({ orders: enriched });
  } catch (err) {
    handleDbError(res, err, 'Failed to fetch orders.');
  }
});

app.get('/api/orders/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const rawId = String(req.params['id']).trim();
    const isNumeric = /^\d+$/.test(rawId);
    const [order] = await db
      .select()
      .from(orders)
      .where(isNumeric ? eq(orders.id, Number(rawId)) : eq(orders.orderNumber, rawId.toUpperCase()))
      .limit(1);
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const u = req.authUser!;
    if (u.role === 'customer' && order.customerId !== u.customerId) {
      res.status(403).json({ error: 'Forbidden: Order belongs to another customer.' });
      return;
    }
    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
    const [cust] = await db.select().from(customers).where(eq(customers.id, order.customerId)).limit(1);
    const approvals = await db.select().from(approvalRequests).where(eq(approvalRequests.orderId, order.id)).orderBy(desc(approvalRequests.createdAt));
    res.json({ order: { ...order, items, customer: cust ?? null, approvals } });
  } catch (err) {
    handleDbError(res, err, 'Failed to fetch order details.');
  }
});

// ============================================================
// Conversations & Real-time AI Chat
// ============================================================
app.get('/api/conversations', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.authUser!;
    const rows =
      u.role === 'customer'
        ? u.customerId
          ? await db
              .select()
              .from(conversations)
              .where(eq(conversations.customerId, u.customerId))
              .orderBy(desc(conversations.lastMessageAt))
          : []
        : await db.select().from(conversations).orderBy(desc(conversations.lastMessageAt));

    const allCustomers = await db.select().from(customers);
    const allAgents = await db.select().from(supportAgents);
    const allMsgs = await db.select().from(messages).orderBy(desc(messages.createdAt));

    const custMap = new Map(allCustomers.map((c) => [c.id, c]));
    const agentMap = new Map(allAgents.map((a) => [a.id, a]));

    const enriched = rows.map((c) => {
      const convMsgs = allMsgs.filter((m) => m.conversationId === c.id);
      return {
        ...c,
        customer: custMap.get(c.customerId) ?? null,
        agent: c.assignedAgentId ? agentMap.get(c.assignedAgentId) ?? null : null,
        messageCount: convMsgs.length,
        lastMessage: convMsgs[0] ?? null,
      };
    });

    res.json({ conversations: enriched });
  } catch (err) {
    handleDbError(res, err, 'Failed to fetch conversations.');
  }
});

app.get('/api/conversations/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    const [conv] = await db.select().from(conversations).where(eq(conversations.id, id)).limit(1);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    const u = req.authUser!;
    if (u.role === 'customer' && conv.customerId !== u.customerId) {
      res.status(403).json({ error: 'Forbidden: Conversation access denied.' });
      return;
    }
    const msgs = await db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conv.id))
      .orderBy(asc(messages.createdAt));
    const [cust] = await db.select().from(customers).where(eq(customers.id, conv.customerId)).limit(1);
    const custOrders = await db.select().from(orders).where(eq(orders.customerId, conv.customerId)).orderBy(desc(orders.orderedAt));
    const relatedApprovals = await db
      .select()
      .from(approvalRequests)
      .where(eq(approvalRequests.conversationId, conv.id))
      .orderBy(desc(approvalRequests.createdAt));

    res.json({
      conversation: {
        ...conv,
        customer: cust ?? null,
        orders: custOrders,
        messages: msgs,
        approvals: relatedApprovals,
      },
    });
  } catch (err) {
    handleDbError(res, err, 'Failed to load conversation.');
  }
});

const createConversationSchema = z.object({
  subject: z.string().min(2).max(160),
  customerId: z.number().int().positive().optional(),
  channel: z.string().max(32).optional(),
});

app.post('/api/conversations', requireAuth, async (req: AuthRequest, res) => {
  try {
    const body = createConversationSchema.parse(req.body);
    const u = req.authUser!;
    let customerId = u.customerId;
    if (u.role !== 'customer' && body.customerId) {
      customerId = body.customerId;
    }
    if (!customerId) {
      const [firstCust] = await db.select().from(customers).orderBy(asc(customers.id)).limit(1);
      if (!firstCust) {
        res.status(400).json({ error: 'No customer profile available.' });
        return;
      }
      customerId = firstCust.id;
    }

    const code = `CNV-${Math.floor(2000 + Math.random() * 7999)}-${Date.now().toString().slice(-3)}`;
    const [conv] = await db
      .insert(conversations)
      .values({
        conversationCode: code,
        customerId,
        subject: sanitizeUserText(body.subject, 160),
        channel: body.channel ?? 'web_chat',
        status: 'open',
        aiHandled: true,
      })
      .returning();

    res.status(201).json({ conversation: conv });
  } catch (err) {
    handleDbError(res, err, 'Failed to create conversation.');
  }
});

const chatSchema = z.object({
  conversationId: z.number().int().positive().optional(),
  customerId: z.number().int().positive().optional(),
  message: z.string().min(1).max(4000),
  attachments: z
    .array(
      z.object({
        name: z.string().max(120),
        size: z.number().nonnegative().max(10_000_000),
        mimeType: z.string().max(120),
      }),
    )
    .optional(),
});

app.post('/api/chat', requireAuth, chatLimiter, async (req: AuthRequest, res) => {
  try {
    const body = chatSchema.parse(req.body);
    const u = req.authUser!;

    // Determine authorized customer context
    let customerId = u.customerId;
    if (u.role !== 'customer' && body.customerId) {
      customerId = body.customerId;
    }
    if (!customerId) {
      const [firstCust] = await db.select().from(customers).orderBy(asc(customers.id)).limit(1);
      if (!firstCust) {
        res.status(400).json({ error: 'No customer account linked to this request.' });
        return;
      }
      customerId = firstCust.id;
    }

    let conversationId = body.conversationId;
    if (conversationId) {
      const [conv] = await db.select().from(conversations).where(eq(conversations.id, conversationId)).limit(1);
      if (!conv) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }
      if (u.role === 'customer' && conv.customerId !== u.customerId) {
        res.status(403).json({ error: 'Forbidden: Cannot post to another customer conversation.' });
        return;
      }
      customerId = conv.customerId;
    } else {
      const code = `CNV-${Math.floor(2000 + Math.random() * 7999)}-${Date.now().toString().slice(-3)}`;
      const [newConv] = await db
        .insert(conversations)
        .values({
          conversationCode: code,
          customerId,
          subject: sanitizeUserText(body.message, 80),
          channel: 'web_chat',
          status: 'open',
          aiHandled: true,
        })
        .returning();
      conversationId = newConv.id;
    }

    const result = await runCustomerSupportChat({
      conversationId,
      customerId,
      userMessage: body.message,
      actorUserId: u.id,
      actorEmail: u.email,
      actorRole: u.role,
      attachments: body.attachments,
    });

    res.json({ conversationId, ...result });
  } catch (err) {
    handleDbError(res, err, 'AI support agent failed to process message.');
  }
});

const agentReplySchema = z.object({
  content: z.string().min(1).max(4000),
});

app.post('/api/conversations/:id/reply', requireAuth, requireRole(['admin', 'agent']), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const body = agentReplySchema.parse(req.body);
    const u = req.authUser!;

    const [conv] = await db.select().from(conversations).where(eq(conversations.id, id)).limit(1);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    const [msg] = await db
      .insert(messages)
      .values({
        conversationId: id,
        senderType: 'agent',
        senderUserId: u.id,
        content: sanitizeUserText(body.content, 4000),
      })
      .returning();

    await db
      .update(conversations)
      .set({ aiHandled: false, lastMessageAt: new Date(), updatedAt: new Date() })
      .where(eq(conversations.id, id));

    await logAuditEvent({
      actorUserId: u.id,
      actorEmail: u.email,
      actorRole: u.role,
      action: 'conversation.human_reply',
      resourceType: 'conversation',
      resourceId: conv.conversationCode,
      status: 'success',
    });

    res.status(201).json({ message: msg });
  } catch (err) {
    handleDbError(res, err, 'Failed to send agent reply.');
  }
});

app.post('/api/conversations/:id/escalate', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const u = req.authUser!;
    const [conv] = await db.select().from(conversations).where(eq(conversations.id, id)).limit(1);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    if (u.role === 'customer' && conv.customerId !== u.customerId) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const [updated] = await db
      .update(conversations)
      .set({ status: 'escalated', aiHandled: false, updatedAt: new Date() })
      .where(eq(conversations.id, id))
      .returning();

    await db.insert(messages).values({
      conversationId: id,
      senderType: 'system',
      content: 'This conversation has been escalated to a human support specialist. An agent will join shortly.',
    });

    await db.insert(notifications).values({
      recipientRole: 'agent',
      title: `Escalated conversation ${conv.conversationCode}`,
      body: conv.subject,
      type: 'ticket_escalated',
      entityType: 'conversation',
      entityId: id,
    });

    await logAuditEvent({
      actorUserId: u.id,
      actorEmail: u.email,
      actorRole: u.role,
      action: 'conversation.escalated',
      resourceType: 'conversation',
      resourceId: conv.conversationCode,
      status: 'success',
    });

    res.json({ conversation: updated });
  } catch (err) {
    handleDbError(res, err, 'Failed to escalate conversation.');
  }
});

app.post('/api/conversations/:id/status', requireAuth, requireRole(['admin', 'agent']), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const schema = z.object({ status: z.enum(['open', 'awaiting_approval', 'escalated', 'resolved', 'closed']) });
    const body = schema.parse(req.body);
    const [updated] = await db
      .update(conversations)
      .set({ status: body.status, updatedAt: new Date() })
      .where(eq(conversations.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    res.json({ conversation: updated });
  } catch (err) {
    handleDbError(res, err, 'Failed to update conversation status.');
  }
});

// ============================================================
// Support Tickets
// ============================================================
app.get('/api/tickets', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.authUser!;
    const rows =
      u.role === 'customer'
        ? u.customerId
          ? await db.select().from(supportTickets).where(eq(supportTickets.customerId, u.customerId)).orderBy(desc(supportTickets.createdAt))
          : []
        : await db.select().from(supportTickets).orderBy(desc(supportTickets.createdAt));

    const allCustomers = await db.select().from(customers);
    const allOrders = await db.select().from(orders);
    const custMap = new Map(allCustomers.map((c) => [c.id, c]));
    const orderMap = new Map(allOrders.map((o) => [o.id, o]));

    res.json({
      tickets: rows.map((t) => ({
        ...t,
        customer: custMap.get(t.customerId) ?? null,
        order: t.orderId ? orderMap.get(t.orderId) ?? null : null,
      })),
    });
  } catch (err) {
    handleDbError(res, err, 'Failed to load tickets.');
  }
});

const createTicketSchema = z.object({
  subject: z.string().min(3).max(160),
  description: z.string().min(5).max(3000),
  category: z.string().max(40).default('general'),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).default('medium'),
  orderNumber: z.string().max(40).optional(),
  customerId: z.number().int().positive().optional(),
  conversationId: z.number().int().positive().optional(),
});

app.post('/api/tickets', requireAuth, async (req: AuthRequest, res) => {
  try {
    const body = createTicketSchema.parse(req.body);
    const u = req.authUser!;
    let customerId = u.customerId;
    if (u.role !== 'customer' && body.customerId) customerId = body.customerId;
    if (!customerId) {
      res.status(400).json({ error: 'Customer profile is required to open a ticket.' });
      return;
    }

    let orderId: number | null = null;
    if (body.orderNumber) {
      const [ord] = await db.select().from(orders).where(eq(orders.orderNumber, body.orderNumber.toUpperCase())).limit(1);
      if (ord && (u.role !== 'customer' || ord.customerId === customerId)) {
        orderId = ord.id;
      }
    }

    const ticketNumber = `TCK-${Math.floor(5000 + Math.random() * 4999)}`;
    const [ticket] = await db
      .insert(supportTickets)
      .values({
        ticketNumber,
        customerId,
        conversationId: body.conversationId ?? null,
        orderId,
        subject: sanitizeUserText(body.subject, 160),
        description: sanitizeUserText(body.description, 3000),
        category: body.category,
        priority: body.priority,
        status: 'open',
      })
      .returning();

    await logAuditEvent({
      actorUserId: u.id,
      actorEmail: u.email,
      actorRole: u.role,
      action: 'ticket.created',
      resourceType: 'support_ticket',
      resourceId: ticket.ticketNumber,
      status: 'success',
    });

    res.status(201).json({ ticket });
  } catch (err) {
    handleDbError(res, err, 'Failed to create ticket.');
  }
});

app.patch('/api/tickets/:id', requireAuth, requireRole(['admin', 'agent']), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const schema = z.object({
      status: z.enum(['open', 'pending_approval', 'in_progress', 'resolved', 'closed']).optional(),
      priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
      assignedAgentId: z.number().int().positive().nullable().optional(),
    });
    const body = schema.parse(req.body);
    const [updated] = await db
      .update(supportTickets)
      .set({ ...body, updatedAt: new Date() })
      .where(eq(supportTickets.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Ticket not found.' });
      return;
    }
    res.json({ ticket: updated });
  } catch (err) {
    handleDbError(res, err, 'Failed to update ticket.');
  }
});

// ============================================================
// Human Approval Workflow (CORE)
// ============================================================
app.get('/api/approvals', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.authUser!;
    const statusFilter = String(req.query['status'] ?? 'all');
    const all = await getEnrichedApprovals(statusFilter);
    const filtered = u.role === 'customer' ? all.filter((a) => a.customerId === u.customerId) : all;
    res.json({ approvals: filtered });
  } catch (err) {
    handleDbError(res, err, 'Failed to fetch approval requests.');
  }
});

app.get('/api/approvals/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const all = await getEnrichedApprovals('all');
    const found = all.find((a) => a.id === id);
    if (!found) {
      res.status(404).json({ error: 'Approval request not found.' });
      return;
    }
    const u = req.authUser!;
    if (u.role === 'customer' && found.customerId !== u.customerId) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const events = await db
      .select()
      .from(approvalEvents)
      .where(eq(approvalEvents.approvalRequestId, id))
      .orderBy(asc(approvalEvents.createdAt));

    res.json({ approval: { ...found, events } });
  } catch (err) {
    handleDbError(res, err, 'Failed to fetch approval request.');
  }
});

const createApprovalSchema = z.object({
  customerId: z.number().int().positive(),
  orderId: z.number().int().positive().nullable().optional(),
  conversationId: z.number().int().positive().nullable().optional(),
  actionType: z.enum([
    'order_cancellation',
    'refund',
    'return_approval',
    'address_change',
    'payment_adjustment',
    'compensation_discount',
  ]),
  originalMessage: z.string().min(3).max(2000),
  aiRecommendation: z.string().min(3).max(2000),
  proposedResponse: z.string().min(3).max(2000),
  proposedPayload: z.record(z.string(), z.unknown()).optional(),
  amountCents: z.number().int().nonnegative().optional(),
  idempotencyKey: z.string().max(128).optional(),
});

app.post('/api/approvals', requireAuth, async (req: AuthRequest, res) => {
  try {
    const body = createApprovalSchema.parse(req.body);
    const u = req.authUser!;
    if (u.role === 'customer' && body.customerId !== u.customerId) {
      res.status(403).json({ error: 'Forbidden: Cannot create approval for another customer.' });
      return;
    }
    const result = await createApprovalRequest({
      ...body,
      proposedPayload: body.proposedPayload ?? {},
      actorType: u.role,
      actorUserId: u.id,
    });
    res.status(result.deduplicated ? 200 : 201).json(result);
  } catch (err) {
    handleDbError(res, err, 'Failed to create approval request.');
  }
});

const decisionSchema = z.object({
  decisionNote: z.string().max(1000).optional(),
  editedResponse: z.string().max(4000).optional(),
  editedAmountCents: z.number().int().nonnegative().optional(),
  editedPayload: z.record(z.string(), z.unknown()).optional(),
});

app.post('/api/approvals/:id/approve', requireAuth, requireRole(['admin', 'agent']), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const body = decisionSchema.parse(req.body ?? {});
    const updated = await processApprovalDecision({
      approvalId: id,
      actor: req.authUser!,
      decision: 'approve',
      decisionNote: body.decisionNote,
      ipAddress: req.ip ?? null,
    });
    res.json({ approval: updated });
  } catch (err) {
    handleDbError(res, err, 'Failed to approve request.');
  }
});

app.post('/api/approvals/:id/reject', requireAuth, requireRole(['admin', 'agent']), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const body = decisionSchema.parse(req.body ?? {});
    const updated = await processApprovalDecision({
      approvalId: id,
      actor: req.authUser!,
      decision: 'reject',
      decisionNote: body.decisionNote,
      editedResponse: body.editedResponse,
      ipAddress: req.ip ?? null,
    });
    res.json({ approval: updated });
  } catch (err) {
    handleDbError(res, err, 'Failed to reject request.');
  }
});

app.post('/api/approvals/:id/edit-and-approve', requireAuth, requireRole(['admin', 'agent']), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const body = decisionSchema.parse(req.body ?? {});
    const updated = await processApprovalDecision({
      approvalId: id,
      actor: req.authUser!,
      decision: 'edit_and_approve',
      decisionNote: body.decisionNote,
      editedResponse: body.editedResponse,
      editedAmountCents: body.editedAmountCents,
      editedPayload: body.editedPayload,
      ipAddress: req.ip ?? null,
    });
    res.json({ approval: updated });
  } catch (err) {
    handleDbError(res, err, 'Failed to edit and approve request.');
  }
});

app.post('/api/approvals/:id/request-info', requireAuth, requireRole(['admin', 'agent']), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const body = decisionSchema.parse(req.body ?? {});
    const updated = await processApprovalDecision({
      approvalId: id,
      actor: req.authUser!,
      decision: 'request_info',
      decisionNote: body.decisionNote,
      ipAddress: req.ip ?? null,
    });
    res.json({ approval: updated });
  } catch (err) {
    handleDbError(res, err, 'Failed to request additional info.');
  }
});

// ============================================================
// AI Knowledge Base (RAG)
// ============================================================
app.get('/api/knowledge', requireAuth, requireRole(['admin', 'agent']), async (_req, res) => {
  try {
    const docs = await db.select().from(knowledgeDocuments).orderBy(desc(knowledgeDocuments.createdAt));
    const chunkCounts = await db
      .select({
        documentId: knowledgeChunks.documentId,
        count: sql<number>`count(*)::int`,
        hasEmbeddings: sql<number>`count(*) filter (where jsonb_array_length(embedding) > 0)::int`,
      })
      .from(knowledgeChunks)
      .groupBy(knowledgeChunks.documentId);
    const metaMap = new Map(chunkCounts.map((c) => [c.documentId, c]));
    res.json({
      documents: docs.map((d) => ({
        ...d,
        chunkCount: metaMap.get(d.id)?.count ?? d.chunkCount,
        embeddedChunks: metaMap.get(d.id)?.hasEmbeddings ?? 0,
      })),
    });
  } catch (err) {
    handleDbError(res, err, 'Failed to fetch knowledge base documents.');
  }
});

app.post('/api/knowledge', requireAuth, requireRole(['admin']), upload.single('file'), async (req: AuthRequest, res) => {
  try {
    const u = req.authUser!;
    const title = sanitizeUserText(String(req.body?.title ?? req.file?.originalname ?? 'Untitled Policy'), 160);
    const category = ['returns', 'refunds', 'shipping', 'products', 'faq', 'policies'].includes(String(req.body?.category))
      ? String(req.body.category)
      : 'policies';

    let content = '';
    let fileName = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`;
    let mimeType = 'text/markdown';

    if (req.file) {
      fileName = path.basename(req.file.originalname).replace(/[^a-zA-Z0-9._-]/g, '_');
      mimeType = req.file.mimetype;
      if (mimeType === 'application/pdf' || fileName.toLowerCase().endsWith('.pdf')) {
        content = await extractTextFromPdfBase64(req.file.buffer.toString('base64'), fileName);
      } else {
        content = req.file.buffer.toString('utf8');
      }
    } else if (req.body?.content) {
      content = String(req.body.content);
    }

    if (content.trim().length < 20) {
      res.status(400).json({ error: 'Document content must contain at least 20 characters of readable text.' });
      return;
    }

    const result = await indexKnowledgeDocument({
      title,
      category,
      fileName,
      mimeType,
      content: content.trim(),
      uploadedByUserId: u.id,
    });

    await logAuditEvent({
      actorUserId: u.id,
      actorEmail: u.email,
      actorRole: u.role,
      action: 'knowledge.indexed',
      resourceType: 'knowledge_document',
      resourceId: String(result.document.id),
      status: 'success',
      metadata: { title, category, chunkCount: result.document.chunkCount, embeddedCount: result.embeddedCount },
    });

    res.status(201).json(result);
  } catch (err) {
    handleDbError(res, err, 'Failed to index knowledge document.');
  }
});

app.post('/api/knowledge/search', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({ query: z.string().min(2).max(500) });
    const body = schema.parse(req.body);
    const results = await searchKnowledgeBase(body.query, 5);
    res.json({ results });
  } catch (err) {
    handleDbError(res, err, 'Knowledge search failed.');
  }
});

app.delete('/api/knowledge/:id', requireAuth, requireRole(['admin']), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const u = req.authUser!;
    const [deleted] = await db.delete(knowledgeDocuments).where(eq(knowledgeDocuments.id, id)).returning();
    if (!deleted) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    await logAuditEvent({
      actorUserId: u.id,
      actorEmail: u.email,
      actorRole: u.role,
      action: 'knowledge.deleted',
      resourceType: 'knowledge_document',
      resourceId: String(id),
      status: 'success',
      metadata: { title: deleted.title },
    });
    res.json({ deleted: true, id });
  } catch (err) {
    handleDbError(res, err, 'Failed to delete document.');
  }
});

// ============================================================
// Agents Management (Admin)
// ============================================================
app.get('/api/agents', requireAuth, requireRole(['admin', 'agent']), async (_req, res) => {
  try {
    const agents = await db.select().from(supportAgents).orderBy(asc(supportAgents.id));
    const allUsers = await db.select({ id: users.id, role: users.role, avatarUrl: users.avatarUrl, isActive: users.isActive }).from(users);
    const userMap = new Map(allUsers.map((u) => [u.id, u]));
    res.json({
      agents: agents.map((a) => ({
        ...a,
        role: userMap.get(a.userId)?.role ?? 'agent',
        avatarUrl: userMap.get(a.userId)?.avatarUrl ?? null,
        isActive: userMap.get(a.userId)?.isActive ?? true,
      })),
    });
  } catch (err) {
    handleDbError(res, err, 'Failed to fetch agents.');
  }
});

const createAgentSchema = z.object({
  displayName: z.string().min(2).max(100),
  email: z.string().email(),
  department: z.string().min(2).max(80).default('General Support'),
  maxApprovalDollars: z.number().min(0).max(50000).default(500),
  role: z.enum(['agent', 'admin']).default('agent'),
});

app.post('/api/agents', requireAuth, requireRole(['admin']), async (req: AuthRequest, res) => {
  try {
    const body = createAgentSchema.parse(req.body);
    const u = req.authUser!;
    const email = body.email.toLowerCase();

    let [userRec] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!userRec) {
      const inserted = await db
        .insert(users)
        .values({
          uid: `invited-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          email,
          fullName: body.displayName,
          role: body.role,
          isActive: true,
        })
        .returning();
      userRec = inserted[0];
    } else {
      const updated = await db
        .update(users)
        .set({ role: body.role, fullName: body.displayName, updatedAt: new Date() })
        .where(eq(users.id, userRec.id))
        .returning();
      userRec = updated[0];
    }

    const [agent] = await db
      .insert(supportAgents)
      .values({
        userId: userRec.id,
        displayName: body.displayName,
        email,
        department: body.department,
        maxApprovalCents: Math.round(body.maxApprovalDollars * 100),
        status: 'available',
      })
      .onConflictDoUpdate({
        target: supportAgents.userId,
        set: {
          displayName: body.displayName,
          department: body.department,
          maxApprovalCents: Math.round(body.maxApprovalDollars * 100),
          updatedAt: new Date(),
        },
      })
      .returning();

    await logAuditEvent({
      actorUserId: u.id,
      actorEmail: u.email,
      actorRole: u.role,
      action: 'agent.upserted',
      resourceType: 'support_agent',
      resourceId: String(agent.id),
      status: 'success',
      metadata: { email, role: body.role, maxApprovalCents: agent.maxApprovalCents },
    });

    res.status(201).json({ agent });
  } catch (err) {
    handleDbError(res, err, 'Failed to save support agent.');
  }
});

app.patch('/api/agents/:id', requireAuth, requireRole(['admin']), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const schema = z.object({
      department: z.string().min(2).max(80).optional(),
      maxApprovalDollars: z.number().min(0).max(50000).optional(),
      status: z.enum(['available', 'busy', 'offline']).optional(),
      role: z.enum(['agent', 'admin']).optional(),
    });
    const body = schema.parse(req.body);
    const [existing] = await db.select().from(supportAgents).where(eq(supportAgents.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Agent not found.' });
      return;
    }

    const updateSet: Partial<typeof supportAgents.$inferInsert> = { updatedAt: new Date() };
    if (body.department) updateSet.department = body.department;
    if (body.status) updateSet.status = body.status;
    if (body.maxApprovalDollars !== undefined) updateSet.maxApprovalCents = Math.round(body.maxApprovalDollars * 100);

    const [updated] = await db.update(supportAgents).set(updateSet).where(eq(supportAgents.id, id)).returning();
    if (body.role) {
      await db.update(users).set({ role: body.role, updatedAt: new Date() }).where(eq(users.id, existing.userId));
    }

    res.json({ agent: updated });
  } catch (err) {
    handleDbError(res, err, 'Failed to update agent.');
  }
});

// ============================================================
// Audit Logs, Notifications & Settings
// ============================================================
app.get('/api/audit-logs', requireAuth, requireRole(['admin', 'agent']), async (req: AuthRequest, res) => {
  try {
    const actionFilter = String(req.query['action'] ?? '').trim();
    const limit = Math.min(200, Math.max(10, Number(req.query['limit'] ?? 100)));
    const rows = actionFilter
      ? await db
          .select()
          .from(auditLogs)
          .where(ilike(auditLogs.action, `%${actionFilter}%`))
          .orderBy(desc(auditLogs.createdAt))
          .limit(limit)
      : await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(limit);
    res.json({ logs: rows });
  } catch (err) {
    handleDbError(res, err, 'Failed to fetch audit logs.');
  }
});

app.get('/api/notifications', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.authUser!;
    const rows = await db
      .select()
      .from(notifications)
      .where(
        or(
          eq(notifications.recipientUserId, u.id),
          eq(notifications.recipientRole, u.role),
          u.role === 'admin' ? eq(notifications.recipientRole, 'agent') : eq(notifications.recipientUserId, u.id),
        ),
      )
      .orderBy(desc(notifications.createdAt))
      .limit(30);
    res.json({ notifications: rows });
  } catch (err) {
    handleDbError(res, err, 'Failed to fetch notifications.');
  }
});

app.patch('/api/notifications/:id/read', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    await db.update(notifications).set({ isRead: true }).where(eq(notifications.id, id));
    res.json({ ok: true });
  } catch (err) {
    handleDbError(res, err, 'Failed to mark notification read.');
  }
});

app.post('/api/notifications/read-all', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.authUser!;
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(or(eq(notifications.recipientUserId, u.id), eq(notifications.recipientRole, u.role)));
    res.json({ ok: true });
  } catch (err) {
    handleDbError(res, err, 'Failed to mark notifications read.');
  }
});

app.get('/api/settings', requireAuth, requireRole(['admin', 'agent']), async (_req, res) => {
  try {
    const rows = await db.select().from(appSettings);
    const map: Record<string, unknown> = {};
    for (const r of rows) map[r.key] = r.value;
    res.json({ settings: map });
  } catch (err) {
    handleDbError(res, err, 'Failed to load settings.');
  }
});

app.put('/api/settings', requireAuth, requireRole(['admin']), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      key: z.enum(['ai_behavior', 'approval_rules']),
      value: z.record(z.string(), z.unknown()),
    });
    const body = schema.parse(req.body);
    const u = req.authUser!;
    const [saved] = await db
      .insert(appSettings)
      .values({ key: body.key, value: body.value, updatedByUserId: u.id, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value: body.value, updatedByUserId: u.id, updatedAt: new Date() },
      })
      .returning();

    await logAuditEvent({
      actorUserId: u.id,
      actorEmail: u.email,
      actorRole: u.role,
      action: 'settings.updated',
      resourceType: 'app_settings',
      resourceId: body.key,
      status: 'success',
      metadata: body.value,
    });

    res.json({ setting: saved });
  } catch (err) {
    handleDbError(res, err, 'Failed to save settings.');
  }
});

// Safe error handler for Multer / JSON parsing
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error('Unhandled server error:', err);
  res.status(400).json({ error: err.message || 'Bad request.' });
});

async function startServer() {
  const isProduction = process.env['NODE_ENV'] === 'production';
  const port = Number(process.env['PORT'] || 3000);

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`ClearDesk server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ClearDesk server:', err);
  process.exit(1);
});
