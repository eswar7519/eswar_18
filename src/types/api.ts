export type UserRole = 'customer' | 'agent' | 'admin';

export interface AuthUser {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  role: UserRole;
  avatarUrl: string | null;
  isActive: boolean;
  customerId: number | null;
}

export interface CustomerRecord {
  id: number;
  customerCode: string;
  name: string;
  email: string;
  phone: string | null;
  tier: string;
  avatarUrl: string | null;
  totalSpentCents: number;
  orderCount?: number;
  calculatedSpentCents?: number;
  createdAt: string;
}

export interface OrderItemRecord {
  id: number;
  orderId: number;
  sku: string;
  productName: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

export interface OrderRecord {
  id: number;
  orderNumber: string;
  customerId: number;
  status: string;
  subtotalCents: number;
  refundedCents: number;
  shippingAddress: string;
  carrier: string | null;
  trackingNumber: string | null;
  estimatedDelivery: string | null;
  paymentStatus: string;
  notes: string | null;
  orderedAt: string;
  items?: OrderItemRecord[];
  customer?: CustomerRecord | null;
}

export interface MessageRecord {
  id: number;
  conversationId: number;
  senderType: 'customer' | 'ai' | 'agent' | 'system';
  senderUserId: number | null;
  content: string;
  attachments?: Array<{ name: string; size: number; mimeType: string }>;
  toolCalls?: Array<{ name: string; arguments: Record<string, unknown>; resultSummary: string }>;
  citations?: Array<{ documentId: number; title: string; snippet: string }>;
  approvalRequestId?: number | null;
  createdAt: string;
}

export interface ConversationRecord {
  id: number;
  conversationCode: string;
  customerId: number;
  assignedAgentId: number | null;
  channel: string;
  subject: string;
  status: string;
  aiHandled: boolean;
  detectedOrderNumber: string | null;
  lastMessageAt: string;
  createdAt: string;
  customer?: CustomerRecord | null;
  agent?: AgentRecord | null;
  messageCount?: number;
  lastMessage?: MessageRecord | null;
  messages?: MessageRecord[];
  orders?: OrderRecord[];
  approvals?: ApprovalRecord[];
}

export interface ApprovalEventRecord {
  id: number;
  approvalRequestId: number;
  actorType: string;
  eventType: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface ApprovalRecord {
  id: number;
  requestCode: string;
  customerId: number;
  orderId: number | null;
  conversationId: number | null;
  ticketId: number | null;
  actionType: string;
  originalMessage: string;
  aiRecommendation: string;
  proposedResponse: string;
  proposedPayload: Record<string, unknown>;
  amountCents: number;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  status: 'pending' | 'info_requested' | 'approved' | 'rejected' | 'failed';
  decisionNote: string | null;
  executionResult: Record<string, unknown> | null;
  reviewedAt: string | null;
  executedAt: string | null;
  createdAt: string;
  customer?: CustomerRecord | null;
  order?: OrderRecord | null;
  reviewer?: { id: number; fullName: string; email: string; role: string } | null;
  events?: ApprovalEventRecord[];
}

export interface TicketRecord {
  id: number;
  ticketNumber: string;
  customerId: number;
  conversationId: number | null;
  orderId: number | null;
  subject: string;
  description: string;
  category: string;
  priority: string;
  status: string;
  createdAt: string;
  customer?: CustomerRecord | null;
  order?: OrderRecord | null;
}

export interface KnowledgeDocRecord {
  id: number;
  title: string;
  category: string;
  fileName: string;
  mimeType: string;
  content: string;
  chunkCount: number;
  embeddedChunks?: number;
  status: string;
  createdAt: string;
}

export interface AgentRecord {
  id: number;
  userId: number;
  displayName: string;
  email: string;
  department: string;
  maxApprovalCents: number;
  status: string;
  handledCount: number;
  role?: string;
  avatarUrl?: string | null;
}

export interface NotificationRecord {
  id: number;
  title: string;
  body: string;
  type: string;
  entityType: string | null;
  entityId: number | null;
  isRead: boolean;
  createdAt: string;
}

export interface AuditLogRecord {
  id: number;
  actorEmail: string;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId: string;
  status: string;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
}

export interface AnalyticsResponse {
  kpis: {
    totalCustomers: number;
    totalConversations: number;
    openSupportTickets: number;
    pendingApprovals: number;
    approvedRequests: number;
    rejectedRequests: number;
    aiAutomationRate: number;
    avgResponseTimeMinutes: number;
    totalOrderVolumeCents: number;
    totalRefundedCents: number;
    knowledgeDocuments: number;
  };
  approvalsByType: Array<{ actionType: string; pending: number; approved: number; rejected: number }>;
  channelBreakdown: Array<{ name: string; value: number }>;
  orderStatusBreakdown: Array<{ status: string; count: number }>;
}

export function formatCurrency(cents: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format((cents || 0) / 100);
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function humanizeLabel(value: string): string {
  return value.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
