import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').notNull().unique(),
    email: text('email').notNull().unique(),
    fullName: text('full_name').notNull(),
    role: text('role').notNull().default('customer'), // 'customer' | 'agent' | 'admin'
    avatarUrl: text('avatar_url'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('users_role_idx').on(table.role)],
);

export const customers = pgTable(
  'customers',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'set null' })
      .unique(),
    customerCode: text('customer_code').notNull().unique(),
    name: text('name').notNull(),
    email: text('email').notNull().unique(),
    phone: text('phone'),
    tier: text('tier').notNull().default('standard'), // 'standard' | 'pro' | 'enterprise'
    avatarUrl: text('avatar_url'),
    totalSpentCents: integer('total_spent_cents').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('customers_email_idx').on(table.email)],
);

export const supportAgents = pgTable(
  'support_agents',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull()
      .unique(),
    displayName: text('display_name').notNull(),
    email: text('email').notNull().unique(),
    department: text('department').notNull().default('General Support'),
    maxApprovalCents: integer('max_approval_cents').notNull().default(50000), // $500 default
    status: text('status').notNull().default('available'), // 'available' | 'busy' | 'offline'
    handledCount: integer('handled_count').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('support_agents_status_idx').on(table.status)],
);

export const orders = pgTable(
  'orders',
  {
    id: serial('id').primaryKey(),
    orderNumber: text('order_number').notNull().unique(),
    customerId: integer('customer_id')
      .references(() => customers.id, { onDelete: 'cascade' })
      .notNull(),
    status: text('status').notNull().default('processing'),
    // 'processing' | 'confirmed' | 'shipped' | 'delivered' | 'cancelled' | 'refunded' | 'partially_refunded' | 'return_requested'
    subtotalCents: integer('subtotal_cents').notNull(),
    refundedCents: integer('refunded_cents').notNull().default(0),
    shippingAddress: text('shipping_address').notNull(),
    carrier: text('carrier'),
    trackingNumber: text('tracking_number'),
    estimatedDelivery: text('estimated_delivery'),
    paymentStatus: text('payment_status').notNull().default('paid'), // 'paid' | 'partially_refunded' | 'refunded' | 'voided' | 'failed'
    notes: text('notes'),
    orderedAt: timestamp('ordered_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('orders_customer_id_idx').on(table.customerId),
    index('orders_status_idx').on(table.status),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: serial('id').primaryKey(),
    orderId: integer('order_id')
      .references(() => orders.id, { onDelete: 'cascade' })
      .notNull(),
    sku: text('sku').notNull(),
    productName: text('product_name').notNull(),
    quantity: integer('quantity').notNull(),
    unitPriceCents: integer('unit_price_cents').notNull(),
    lineTotalCents: integer('line_total_cents').notNull(),
  },
  (table) => [index('order_items_order_id_idx').on(table.orderId)],
);

export const conversations = pgTable(
  'conversations',
  {
    id: serial('id').primaryKey(),
    conversationCode: text('conversation_code').notNull().unique(),
    customerId: integer('customer_id')
      .references(() => customers.id, { onDelete: 'cascade' })
      .notNull(),
    assignedAgentId: integer('assigned_agent_id').references(() => supportAgents.id, {
      onDelete: 'set null',
    }),
    channel: text('channel').notNull().default('web_chat'),
    subject: text('subject').notNull(),
    status: text('status').notNull().default('open'), // 'open' | 'awaiting_approval' | 'escalated' | 'resolved' | 'closed'
    aiHandled: boolean('ai_handled').notNull().default(true),
    detectedOrderNumber: text('detected_order_number'),
    previousInteractionId: text('previous_interaction_id'),
    lastMessageAt: timestamp('last_message_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('conversations_customer_id_idx').on(table.customerId),
    index('conversations_status_idx').on(table.status),
  ],
);

export const messages = pgTable(
  'messages',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    senderType: text('sender_type').notNull(), // 'customer' | 'ai' | 'agent' | 'system'
    senderUserId: integer('sender_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    content: text('content').notNull(),
    attachments: jsonb('attachments').$type<Array<{ name: string; size: number; mimeType: string }>>().default([]),
    toolCalls: jsonb('tool_calls').$type<Array<{ name: string; arguments: Record<string, unknown>; resultSummary: string }>>().default([]),
    citations: jsonb('citations').$type<Array<{ documentId: number; title: string; snippet: string }>>().default([]),
    approvalRequestId: integer('approval_request_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('messages_conversation_id_idx').on(table.conversationId)],
);

export const supportTickets = pgTable(
  'support_tickets',
  {
    id: serial('id').primaryKey(),
    ticketNumber: text('ticket_number').notNull().unique(),
    customerId: integer('customer_id')
      .references(() => customers.id, { onDelete: 'cascade' })
      .notNull(),
    conversationId: integer('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    orderId: integer('order_id').references(() => orders.id, {
      onDelete: 'set null',
    }),
    assignedAgentId: integer('assigned_agent_id').references(() => supportAgents.id, {
      onDelete: 'set null',
    }),
    subject: text('subject').notNull(),
    description: text('description').notNull(),
    category: text('category').notNull().default('general'),
    priority: text('priority').notNull().default('medium'), // 'low' | 'medium' | 'high' | 'urgent'
    status: text('status').notNull().default('open'), // 'open' | 'pending_approval' | 'in_progress' | 'resolved' | 'closed'
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('tickets_customer_id_idx').on(table.customerId),
    index('tickets_status_idx').on(table.status),
  ],
);

export const approvalRequests = pgTable(
  'approval_requests',
  {
    id: serial('id').primaryKey(),
    requestCode: text('request_code').notNull().unique(),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    customerId: integer('customer_id')
      .references(() => customers.id, { onDelete: 'cascade' })
      .notNull(),
    orderId: integer('order_id').references(() => orders.id, {
      onDelete: 'set null',
    }),
    conversationId: integer('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    ticketId: integer('ticket_id').references(() => supportTickets.id, {
      onDelete: 'set null',
    }),
    actionType: text('action_type').notNull(),
    // 'order_cancellation' | 'refund' | 'return_approval' | 'address_change' | 'payment_adjustment' | 'compensation_discount'
    originalMessage: text('original_message').notNull(),
    aiRecommendation: text('ai_recommendation').notNull(),
    proposedResponse: text('proposed_response').notNull(),
    proposedPayload: jsonb('proposed_payload').$type<Record<string, unknown>>().notNull().default({}),
    amountCents: integer('amount_cents').notNull().default(0),
    riskLevel: text('risk_level').notNull().default('medium'), // 'low' | 'medium' | 'high' | 'critical'
    status: text('status').notNull().default('pending'), // 'pending' | 'info_requested' | 'approved' | 'rejected' | 'failed'
    reviewedByUserId: integer('reviewed_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    decisionNote: text('decision_note'),
    executionResult: jsonb('execution_result').$type<Record<string, unknown> | null>().default(null),
    version: integer('version').notNull().default(1),
    reviewedAt: timestamp('reviewed_at'),
    executedAt: timestamp('executed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('approvals_status_idx').on(table.status),
    index('approvals_customer_id_idx').on(table.customerId),
    index('approvals_order_id_idx').on(table.orderId),
    uniqueIndex('approvals_idempotency_idx').on(table.idempotencyKey),
  ],
);

export const approvalEvents = pgTable(
  'approval_events',
  {
    id: serial('id').primaryKey(),
    approvalRequestId: integer('approval_request_id')
      .references(() => approvalRequests.id, { onDelete: 'cascade' })
      .notNull(),
    actorUserId: integer('actor_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    actorType: text('actor_type').notNull(), // 'ai' | 'agent' | 'admin' | 'system' | 'customer'
    eventType: text('event_type').notNull(),
    details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('approval_events_request_id_idx').on(table.approvalRequestId)],
);

export const knowledgeDocuments = pgTable(
  'knowledge_documents',
  {
    id: serial('id').primaryKey(),
    title: text('title').notNull(),
    category: text('category').notNull().default('faq'), // 'returns' | 'refunds' | 'shipping' | 'products' | 'faq' | 'policies'
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull().default('text/plain'),
    content: text('content').notNull(),
    chunkCount: integer('chunk_count').notNull().default(0),
    status: text('status').notNull().default('indexed'), // 'indexed' | 'processing' | 'failed'
    uploadedByUserId: integer('uploaded_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('kb_docs_category_idx').on(table.category)],
);

export const knowledgeChunks = pgTable(
  'knowledge_chunks',
  {
    id: serial('id').primaryKey(),
    documentId: integer('document_id')
      .references(() => knowledgeDocuments.id, { onDelete: 'cascade' })
      .notNull(),
    chunkIndex: integer('chunk_index').notNull(),
    content: text('content').notNull(),
    embedding: jsonb('embedding').$type<number[]>().notNull().default([]),
    tokenCount: integer('token_count').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('kb_chunks_doc_id_idx').on(table.documentId)],
);

export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    recipientUserId: integer('recipient_user_id').references(() => users.id, {
      onDelete: 'cascade',
    }),
    recipientRole: text('recipient_role'), // 'admin' | 'agent' | 'customer' | null
    title: text('title').notNull(),
    body: text('body').notNull(),
    type: text('type').notNull().default('system'),
    entityType: text('entity_type'),
    entityId: integer('entity_id'),
    isRead: boolean('is_read').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('notifications_recipient_idx').on(table.recipientUserId, table.isRead)],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    actorUserId: integer('actor_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    actorEmail: text('actor_email').notNull(),
    actorRole: text('actor_role').notNull(),
    action: text('action').notNull(),
    resourceType: text('resource_type').notNull(),
    resourceId: text('resource_id').notNull(),
    status: text('status').notNull().default('success'), // 'success' | 'denied' | 'failed'
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    ipAddress: text('ip_address'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('audit_logs_action_idx').on(table.action),
    index('audit_logs_created_at_idx').on(table.createdAt),
  ],
);

export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<Record<string, unknown>>().notNull(),
  updatedByUserId: integer('updated_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});
