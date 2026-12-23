import 'dotenv/config';
import { eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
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
} from './schema.ts';
import { chunkText } from '../services/ragService.ts';
import { generateEmbedding } from '../lib/gemini.ts';

const AVATARS = {
  maya: '/src/assets/images/avatar_agent_maya_1798019106639.jpg',
  marcus: '/src/assets/images/avatar_agent_marcus_1798019108054.jpg',
  elena: '/src/assets/images/avatar_customer_elena_1798019108505.jpg',
  devon: '/src/assets/images/avatar_customer_devon_1798019108163.jpg',
};

export async function seedDatabase(forceEmbeddings = false) {
  const existingOrders = await db.select({ count: sql<number>`count(*)::int` }).from(orders);
  if ((existingOrders[0]?.count ?? 0) > 0) {
    console.log('Database already seeded; skipping demo insert.');
    return { seeded: false };
  }

  console.log('Seeding ClearDesk PostgreSQL database with realistic demo data...');

  // 1. Seed Users (Agents & Customers)
  const [mayaUser] = await db
    .insert(users)
    .values({
      uid: 'seed-agent-maya',
      email: 'maya.patel@cleardesk.io',
      fullName: 'Maya Patel',
      role: 'agent',
      avatarUrl: AVATARS.maya,
    })
    .onConflictDoNothing()
    .returning();

  const [marcusUser] = await db
    .insert(users)
    .values({
      uid: 'seed-agent-marcus',
      email: 'marcus.brooks@cleardesk.io',
      fullName: 'Marcus Brooks',
      role: 'agent',
      avatarUrl: AVATARS.marcus,
    })
    .onConflictDoNothing()
    .returning();

  const [elenaUser] = await db
    .insert(users)
    .values({
      uid: 'seed-customer-elena',
      email: 'elena.roberts@northwind.co',
      fullName: 'Elena Roberts',
      role: 'customer',
      avatarUrl: AVATARS.elena,
    })
    .onConflictDoNothing()
    .returning();

  const [devonUser] = await db
    .insert(users)
    .values({
      uid: 'seed-customer-devon',
      email: 'devon.kim@atelierhq.com',
      fullName: 'Devon Kim',
      role: 'customer',
      avatarUrl: AVATARS.devon,
    })
    .onConflictDoNothing()
    .returning();

  // 2. Support Agents
  const [mayaAgent] = await db
    .insert(supportAgents)
    .values({
      userId: mayaUser.id,
      displayName: 'Maya Patel',
      email: 'maya.patel@cleardesk.io',
      department: 'Order Operations',
      maxApprovalCents: 50000, // $500
      status: 'available',
      handledCount: 142,
    })
    .returning();

  const [marcusAgent] = await db
    .insert(supportAgents)
    .values({
      userId: marcusUser.id,
      displayName: 'Marcus Brooks',
      email: 'marcus.brooks@cleardesk.io',
      department: 'Billing & Refunds',
      maxApprovalCents: 100000, // $1,000
      status: 'available',
      handledCount: 98,
    })
    .returning();

  // 3. Customers
  const [elena] = await db
    .insert(customers)
    .values({
      userId: elenaUser.id,
      customerCode: 'CUS-1001',
      name: 'Elena Roberts',
      email: 'elena.roberts@northwind.co',
      phone: '+1 (415) 555-0148',
      tier: 'enterprise',
      avatarUrl: AVATARS.elena,
      totalSpentCents: 184500,
    })
    .returning();

  const [devon] = await db
    .insert(customers)
    .values({
      userId: devonUser.id,
      customerCode: 'CUS-1002',
      name: 'Devon Kim',
      email: 'devon.kim@atelierhq.com',
      phone: '+1 (212) 555-0192',
      tier: 'pro',
      avatarUrl: AVATARS.devon,
      totalSpentCents: 92400,
    })
    .returning();

  const [priya] = await db
    .insert(customers)
    .values({
      customerCode: 'CUS-1003',
      name: 'Priya Nair',
      email: 'priya.nair@fieldnotes.org',
      phone: '+1 (312) 555-0136',
      tier: 'standard',
      totalSpentCents: 46800,
    })
    .returning();

  const [liam] = await db
    .insert(customers)
    .values({
      customerCode: 'CUS-1004',
      name: 'Liam O’Connor',
      email: 'liam@harborstudio.co',
      phone: '+1 (206) 555-0174',
      tier: 'pro',
      totalSpentCents: 112900,
    })
    .returning();

  // 4. Orders + Order Items
  const [ord1] = await db
    .insert(orders)
    .values({
      orderNumber: 'ORD-10042',
      customerId: elena.id,
      status: 'delivered',
      subtotalCents: 24900,
      refundedCents: 0,
      shippingAddress: '742 Evergreen Terrace, Suite 400, San Francisco, CA 94107',
      carrier: 'FedEx Express',
      trackingNumber: 'FX-8829104431',
      estimatedDelivery: 'Delivered Dec 19, 2026',
      paymentStatus: 'paid',
      notes: 'Customer reported outer box corner was slightly dented on arrival.',
    })
    .returning();

  await db.insert(orderItems).values([
    {
      orderId: ord1.id,
      sku: 'CDK-AUDIO-PRO',
      productName: 'Meridian Studio Headphones (Matte Slate)',
      quantity: 1,
      unitPriceCents: 24900,
      lineTotalCents: 24900,
    },
  ]);

  const [ord2] = await db
    .insert(orders)
    .values({
      orderNumber: 'ORD-10051',
      customerId: elena.id,
      status: 'shipped',
      subtotalCents: 15800,
      refundedCents: 0,
      shippingAddress: '742 Evergreen Terrace, Suite 400, San Francisco, CA 94107',
      carrier: 'UPS Ground',
      trackingNumber: '1Z999AA10123456784',
      estimatedDelivery: 'Tomorrow, Dec 24, 2026',
      paymentStatus: 'paid',
    })
    .returning();

  await db.insert(orderItems).values([
    {
      orderId: ord2.id,
      sku: 'CDK-DESK-LAMP',
      productName: 'Arcadia Architect Task Lamp',
      quantity: 1,
      unitPriceCents: 12900,
      lineTotalCents: 12900,
    },
    {
      orderId: ord2.id,
      sku: 'CDK-CABLE-KIT',
      productName: 'Braided USB-C Power Cable (2m)',
      quantity: 1,
      unitPriceCents: 2900,
      lineTotalCents: 2900,
    },
  ]);

  const [ord3] = await db
    .insert(orders)
    .values({
      orderNumber: 'ORD-10063',
      customerId: devon.id,
      status: 'confirmed',
      subtotalCents: 68500,
      refundedCents: 0,
      shippingAddress: '281 Mercer St, Apt 8B, New York, NY 10012',
      carrier: 'DHL Express',
      trackingNumber: 'Pending warehouse scan',
      estimatedDelivery: 'Dec 28, 2026',
      paymentStatus: 'paid',
    })
    .returning();

  await db.insert(orderItems).values([
    {
      orderId: ord3.id,
      sku: 'CDK-MONITOR-27',
      productName: 'Calibrate 27" 4K Reference Display',
      quantity: 1,
      unitPriceCents: 68500,
      lineTotalCents: 68500,
    },
  ]);

  const [ord4] = await db
    .insert(orders)
    .values({
      orderNumber: 'ORD-10074',
      customerId: priya.id,
      status: 'processing',
      subtotalCents: 9400,
      refundedCents: 0,
      shippingAddress: '1120 N Milwaukee Ave, Chicago, IL 60642',
      carrier: 'USPS Priority',
      estimatedDelivery: 'Dec 29, 2026',
      paymentStatus: 'paid',
    })
    .returning();

  await db.insert(orderItems).values([
    {
      orderId: ord4.id,
      sku: 'CDK-NOTE-SET',
      productName: 'Archival Linen Notebook Bundle (3-Pack)',
      quantity: 2,
      unitPriceCents: 4700,
      lineTotalCents: 9400,
    },
  ]);

  const [ord5] = await db
    .insert(orders)
    .values({
      orderNumber: 'ORD-10081',
      customerId: liam.id,
      status: 'delivered',
      subtotalCents: 32000,
      refundedCents: 32000,
      shippingAddress: '1405 Western Ave, Seattle, WA 98101',
      carrier: 'FedEx Ground',
      trackingNumber: 'FX-6192041180',
      estimatedDelivery: 'Delivered Dec 12, 2026',
      paymentStatus: 'refunded',
      notes: 'Full refund issued after carrier confirmed water damage.',
    })
    .returning();

  await db.insert(orderItems).values([
    {
      orderId: ord5.id,
      sku: 'CDK-KBD-MECH',
      productName: 'Tactile 75% Aluminum Keyboard',
      quantity: 1,
      unitPriceCents: 32000,
      lineTotalCents: 32000,
    },
  ]);

  // 5. Conversations + Messages
  const [conv1] = await db
    .insert(conversations)
    .values({
      conversationCode: 'CNV-2001',
      customerId: elena.id,
      assignedAgentId: mayaAgent.id,
      channel: 'web_chat',
      subject: 'Refund request for damaged headphones (ORD-10042)',
      status: 'awaiting_approval',
      aiHandled: true,
      detectedOrderNumber: 'ORD-10042',
    })
    .returning();

  const [conv2] = await db
    .insert(conversations)
    .values({
      conversationCode: 'CNV-2002',
      customerId: devon.id,
      assignedAgentId: marcusAgent.id,
      channel: 'web_chat',
      subject: 'Cancel order ORD-10063 before dispatch',
      status: 'awaiting_approval',
      aiHandled: true,
      detectedOrderNumber: 'ORD-10063',
    })
    .returning();

  const [conv3] = await db
    .insert(conversations)
    .values({
      conversationCode: 'CNV-2003',
      customerId: priya.id,
      channel: 'web_chat',
      subject: 'Address change for ORD-10074',
      status: 'awaiting_approval',
      aiHandled: true,
      detectedOrderNumber: 'ORD-10074',
    })
    .returning();

  const [conv4] = await db
    .insert(conversations)
    .values({
      conversationCode: 'CNV-2004',
      customerId: liam.id,
      assignedAgentId: marcusAgent.id,
      channel: 'web_chat',
      subject: 'Keyboard shipping damage refund (ORD-10081)',
      status: 'resolved',
      aiHandled: false,
      detectedOrderNumber: 'ORD-10081',
    })
    .returning();

  // 6. Support Tickets
  const [tck1] = await db
    .insert(supportTickets)
    .values({
      ticketNumber: 'TCK-5001',
      customerId: elena.id,
      conversationId: conv1.id,
      orderId: ord1.id,
      assignedAgentId: mayaAgent.id,
      subject: 'Refund for left ear cup distortion on ORD-10042',
      description: 'Customer requested a full refund of $249.00 within the 30-day return window.',
      category: 'refunds',
      priority: 'high',
      status: 'pending_approval',
    })
    .returning();

  const [tck2] = await db
    .insert(supportTickets)
    .values({
      ticketNumber: 'TCK-5002',
      customerId: devon.id,
      conversationId: conv2.id,
      orderId: ord3.id,
      assignedAgentId: marcusAgent.id,
      subject: 'Order cancellation requested for ORD-10063',
      description: 'Customer ordered the wrong monitor size and asked to cancel before warehouse pickup.',
      category: 'returns',
      priority: 'urgent',
      status: 'pending_approval',
    })
    .returning();

  await db.insert(supportTickets).values({
    ticketNumber: 'TCK-5003',
    customerId: liam.id,
    conversationId: conv4.id,
    orderId: ord5.id,
    assignedAgentId: marcusAgent.id,
    subject: 'Damaged shipment refund — ORD-10081',
    description: 'Verified carrier water damage claim and processed full refund.',
    category: 'shipping',
    priority: 'medium',
    status: 'resolved',
  });

  // 7. Approval Requests + Events
  const [apr1] = await db
    .insert(approvalRequests)
    .values({
      requestCode: 'APR-3001',
      idempotencyKey: 'seed-apr-3001-ord-10042-refund',
      customerId: elena.id,
      orderId: ord1.id,
      conversationId: conv1.id,
      ticketId: tck1.id,
      actionType: 'refund',
      originalMessage: 'Hi, the left ear cup on my Meridian headphones from ORD-10042 is crackling badly. Can I get a refund?',
      aiRecommendation:
        'Order ORD-10042 ($249.00) was delivered 4 days ago, well within the 30-day return window. Eligible for full refund to original payment method pending hardware inspection waiver or return confirmation.',
      proposedResponse:
        'Your refund of $249.00 for order ORD-10042 (Meridian Studio Headphones) has been approved and submitted to your original payment method. Please allow 3–5 business days for the credit to appear on your statement.',
      proposedPayload: { orderNumber: 'ORD-10042', amountCents: 24900, reason: 'Defective audio driver (left ear cup crackling)' },
      amountCents: 24900,
      riskLevel: 'high',
      status: 'pending',
    })
    .returning();

  const [apr2] = await db
    .insert(approvalRequests)
    .values({
      requestCode: 'APR-3002',
      idempotencyKey: 'seed-apr-3002-ord-10063-cancel',
      customerId: devon.id,
      orderId: ord3.id,
      conversationId: conv2.id,
      ticketId: tck2.id,
      actionType: 'order_cancellation',
      originalMessage: 'I accidentally purchased the 27-inch monitor on ORD-10063 instead of the 32-inch. Please cancel it before it ships!',
      aiRecommendation:
        'Order ORD-10063 ($685.00) is still in "confirmed" status with no carrier scan yet. High-value order (critical risk tier) — requires admin sign-off before voiding payment.',
      proposedResponse:
        'Order ORD-10063 has been cancelled before shipment, and your payment authorization of $685.00 has been voided. You will receive an email confirmation shortly.',
      proposedPayload: { orderNumber: 'ORD-10063', reason: 'Customer ordered wrong size prior to dispatch' },
      amountCents: 68500,
      riskLevel: 'critical',
      status: 'pending',
    })
    .returning();

  const [apr3] = await db
    .insert(approvalRequests)
    .values({
      requestCode: 'APR-3003',
      idempotencyKey: 'seed-apr-3003-ord-10074-address',
      customerId: priya.id,
      orderId: ord4.id,
      conversationId: conv3.id,
      actionType: 'address_change',
      originalMessage: 'Could you update the shipping address on ORD-10074 to 1450 W Division St, Chicago, IL 60642?',
      aiRecommendation:
        'Order ORD-10074 is currently processing and has not shipped yet. Address change is within the same ZIP code (60642), low fraud indicator.',
      proposedResponse:
        'Your shipping address for order ORD-10074 has been updated to 1450 W Division St, Chicago, IL 60642. Estimated delivery remains Dec 29, 2026.',
      proposedPayload: {
        orderNumber: 'ORD-10074',
        oldAddress: '1120 N Milwaukee Ave, Chicago, IL 60642',
        newAddress: '1450 W Division St, Chicago, IL 60642',
        reason: 'Customer moved offices within same ZIP code',
      },
      amountCents: 0,
      riskLevel: 'medium',
      status: 'pending',
    })
    .returning();

  const [apr4] = await db
    .insert(approvalRequests)
    .values({
      requestCode: 'APR-3004',
      idempotencyKey: 'seed-apr-3004-ord-10081-refund',
      customerId: liam.id,
      orderId: ord5.id,
      conversationId: conv4.id,
      actionType: 'refund',
      originalMessage: 'My keyboard arrived wet inside the carton on ORD-10081. Attaching courier claim photo.',
      aiRecommendation: 'Carrier damage claim confirmed. Full refund of $320.00 recommended.',
      proposedResponse:
        'We have approved and processed a full refund of $320.00 for order ORD-10081 due to carrier water damage.',
      proposedPayload: { orderNumber: 'ORD-10081', amountCents: 32000, reason: 'Confirmed carrier water damage' },
      amountCents: 32000,
      riskLevel: 'high',
      status: 'approved',
      reviewedByUserId: marcusUser.id,
      decisionNote: 'Verified FedEx damage claim reference #FDX-99210.',
      executionResult: { ok: true, orderNumber: 'ORD-10081', refundedAmountCents: 32000, referenceId: 'REF-812044' },
      reviewedAt: new Date(Date.now() - 1000 * 60 * 60 * 18),
      executedAt: new Date(Date.now() - 1000 * 60 * 60 * 18),
    })
    .returning();

  const [apr5] = await db
    .insert(approvalRequests)
    .values({
      requestCode: 'APR-3005',
      idempotencyKey: 'seed-apr-3005-ord-10042-discount',
      customerId: elena.id,
      orderId: ord1.id,
      actionType: 'compensation_discount',
      originalMessage: 'Can I also receive a $150 loyalty credit for the inconvenience?',
      aiRecommendation: 'Customer already has a pending full refund request (APR-3001). Recommend declining duplicate goodwill credit exceeding $25 policy cap.',
      proposedResponse:
        'We are unable to issue an additional $150 goodwill credit alongside a full refund request. Our team is actively reviewing your refund on ORD-10042.',
      proposedPayload: { reason: 'Exceeds standard goodwill cap while refund is pending' },
      amountCents: 15000,
      riskLevel: 'medium',
      status: 'rejected',
      reviewedByUserId: mayaUser.id,
      decisionNote: 'Exceeds goodwill policy when full refund is already pending.',
      reviewedAt: new Date(Date.now() - 1000 * 60 * 60 * 8),
    })
    .returning();

  // Messages tied to conversations
  await db.insert(messages).values([
    {
      conversationId: conv1.id,
      senderType: 'customer',
      senderUserId: elenaUser.id,
      content: 'Hi, the left ear cup on my Meridian headphones from ORD-10042 is crackling badly. Can I get a refund?',
    },
    {
      conversationId: conv1.id,
      senderType: 'ai',
      content:
        'I verified order ORD-10042 (Meridian Studio Headphones, $249.00), delivered on Dec 19, 2026 — well within our 30-day refund policy. Your refund request (APR-3001) has been submitted and is awaiting review by our support team. No refund has been charged back yet.',
      toolCalls: [
        { name: 'get_order_details', arguments: { order_number: 'ORD-10042' }, resultSummary: '{"found":true,"status":"delivered","subtotalDollars":"249.00"}' },
        { name: 'search_knowledge_base', arguments: { query: 'refund policy defective headphones 30 days' }, resultSummary: '{"resultsFound":1}' },
        { name: 'request_refund', arguments: { order_number: 'ORD-10042', amount_dollars: 249 }, resultSummary: '{"submitted":true,"requestCode":"APR-3001"}' },
      ],
      approvalRequestId: apr1.id,
    },
    {
      conversationId: conv2.id,
      senderType: 'customer',
      senderUserId: devonUser.id,
      content: 'I accidentally purchased the 27-inch monitor on ORD-10063 instead of the 32-inch. Please cancel it before it ships!',
    },
    {
      conversationId: conv2.id,
      senderType: 'ai',
      content:
        'I checked ORD-10063 ($685.00). It is currently in confirmed status and has not been scanned by DHL yet. I have submitted cancellation request APR-3002 for urgent human administrator review before dispatch.',
      toolCalls: [
        { name: 'get_order_details', arguments: { order_number: 'ORD-10063' }, resultSummary: '{"found":true,"status":"confirmed"}' },
        { name: 'request_order_cancellation', arguments: { order_number: 'ORD-10063' }, resultSummary: '{"submitted":true,"requestCode":"APR-3002"}' },
      ],
      approvalRequestId: apr2.id,
    },
    {
      conversationId: conv3.id,
      senderType: 'customer',
      content: 'Could you update the shipping address on ORD-10074 to 1450 W Division St, Chicago, IL 60642?',
    },
    {
      conversationId: conv3.id,
      senderType: 'ai',
      content:
        'Order ORD-10074 is still processing, so it is eligible for an address update request. Your request (APR-3003) has been submitted and is awaiting review by our support team.',
      approvalRequestId: apr3.id,
    },
    {
      conversationId: conv4.id,
      senderType: 'customer',
      content: 'My keyboard arrived wet inside the carton on ORD-10081.',
    },
    {
      conversationId: conv4.id,
      senderType: 'agent',
      senderUserId: marcusUser.id,
      content: 'We have approved and processed a full refund of $320.00 for order ORD-10081 due to carrier water damage. Reference: REF-812044.',
      approvalRequestId: apr4.id,
    },
  ]);

  // Approval Events
  await db.insert(approvalEvents).values([
    { approvalRequestId: apr1.id, actorType: 'ai', eventType: 'created', details: { actionType: 'refund', amountCents: 24900 } },
    { approvalRequestId: apr2.id, actorType: 'ai', eventType: 'created', details: { actionType: 'order_cancellation', amountCents: 68500 } },
    { approvalRequestId: apr3.id, actorType: 'ai', eventType: 'created', details: { actionType: 'address_change' } },
    { approvalRequestId: apr4.id, actorType: 'ai', eventType: 'created', details: { actionType: 'refund', amountCents: 32000 } },
    { approvalRequestId: apr4.id, actorUserId: marcusUser.id, actorType: 'agent', eventType: 'approved', details: { decisionNote: 'Verified FedEx damage claim.' } },
    { approvalRequestId: apr4.id, actorType: 'system', eventType: 'execution_succeeded', details: { referenceId: 'REF-812044' } },
    { approvalRequestId: apr5.id, actorUserId: mayaUser.id, actorType: 'agent', eventType: 'rejected', details: { decisionNote: 'Exceeds goodwill policy.' } },
  ]);

  // 8. Knowledge Base Documents + Chunks
  const kbSeeds = [
    {
      title: 'Refund Policy & Processing Timelines',
      category: 'refunds',
      fileName: 'refund-policy-2026.md',
      content: `ClearDesk Retail Refund Policy (Effective 2026)

Eligibility Window: Customers may request a full refund within 30 calendar days of confirmed delivery for unused items or defective hardware. Defective products reported within 30 days qualify for a prepaid return label or immediate damage waiver upon support review.

Human Approval Requirement: All refunds must be reviewed and approved by a human support agent or administrator before execution. Refunds exceeding $500 require administrator approval.

Processing Time: Once approved, refunds are returned to the original payment method within 3–5 business days (credit cards) or up to 7 business days (bank debit). Partial refunds may be issued for minor cosmetic packaging issues or missing accessories.

Non-Refundable Items: Gift cards, opened archival paper consumables, and custom engraved hardware are non-refundable unless damaged in transit.`,
    },
    {
      title: 'Returns & RMA Approval Policy',
      category: 'returns',
      fileName: 'returns-policy.md',
      content: `Returns & RMA Procedure

Customers can initiate a return within 30 days of delivery. Every return request generates an approval ticket reviewed by our Order Operations team.

Once approved, an RMA (Return Merchandise Authorization) code such as RMA-48210 is generated along with a prepaid shipping label. Items should be packed in original protective packaging whenever possible.

Restocking Fee: There is $0 restocking fee for defective or incorrectly fulfilled orders. For buyer-remorse returns of opened electronics over $200, a $15 inspection fee may apply at the agent's discretion.`,
    },
    {
      title: 'Shipping, Carriers & Delivery FAQ',
      category: 'shipping',
      fileName: 'shipping-faq.md',
      content: `Shipping & Delivery Guide

Domestic Shipping Tiers:
- Standard Ground (UPS Ground / USPS Priority): 3–6 business days ($9.95, free on orders over $150).
- Express Shipping (FedEx Express / DHL Express): 1–2 business days ($24.00).

Order Cut-off: Confirmed orders placed before 2:00 PM local warehouse time ship the same business day.

Tracking Updates: Tracking numbers are assigned once the carrier scans the parcel at our fulfillment center. If a parcel shows "Pending warehouse scan," it has been packed and is awaiting carrier pickup.

Address Changes: Shipping addresses can only be updated while an order is in "processing" or "confirmed" status prior to carrier scan. All post-confirmation address changes require human support verification.`,
    },
    {
      title: 'Order Cancellation & Goodwill Credit Policy',
      category: 'policies',
      fileName: 'cancellation-and-credits.md',
      content: `Order Cancellation Rules

Orders in "processing" or "confirmed" status (before carrier pickup) are eligible for cancellation approval. Once an order is "shipped" or "delivered," it cannot be cancelled — customers should instead request a return after delivery.

Payment Authorizations: Voided payment authorizations typically drop off customer bank statements within 2–4 business days.

Goodwill Compensation: Support agents may propose a discretionary goodwill voucher up to $25 for minor carrier delays. Vouchers above $25 require administrator approval and are never issued alongside an already approved full refund on the same order.`,
    },
    {
      title: 'Product Warranty & Hardware Care Guide',
      category: 'products',
      fileName: 'product-warranty.md',
      content: `ClearDesk Hardware Warranty

Meridian Studio Headphones (CDK-AUDIO-PRO): Covered by a 2-year limited warranty against acoustic driver failure, headband structural cracks, and USB-C charging defects. Left/right ear cup crackling qualifies for priority warranty replacement or refund.

Calibrate 27" 4K Reference Display (CDK-MONITOR-27): Covered by a 3-year panel warranty including zero-dead-pixel coverage within the first 90 days.

Tactile 75% Aluminum Keyboard (CDK-KBD-MECH): Covered by a 2-year warranty covering PCB, hot-swap sockets, and anodized frame defects. Water damage from carrier transit is fully covered under shipping insurance.`,
    },
  ];

  for (const seedDoc of kbSeeds) {
    const chunks = chunkText(seedDoc.content);
    const [doc] = await db
      .insert(knowledgeDocuments)
      .values({
        title: seedDoc.title,
        category: seedDoc.category,
        fileName: seedDoc.fileName,
        mimeType: 'text/markdown',
        content: seedDoc.content,
        chunkCount: chunks.length,
        status: 'indexed',
        uploadedByUserId: mayaUser.id,
      })
      .returning();

    for (let i = 0; i < chunks.length; i++) {
      let embedding: number[] = [];
      if (forceEmbeddings && process.env['GEMINI_API_KEY']) {
        try {
          embedding = await generateEmbedding(`${seedDoc.title}\n${chunks[i]}`);
        } catch {
          embedding = [];
        }
      }
      await db.insert(knowledgeChunks).values({
        documentId: doc.id,
        chunkIndex: i,
        content: chunks[i],
        embedding,
        tokenCount: Math.ceil(chunks[i].length / 4),
      });
    }
  }

  // 9. Settings
  await db
    .insert(appSettings)
    .values([
      {
        key: 'ai_behavior',
        value: {
          companyName: 'ClearDesk Retail',
          tone: 'calm, concise, empathetic, and factual',
          model: 'gemini-helium',
          autoEscalateOnLowConfidence: true,
          ragTopK: 4,
        },
        updatedByUserId: mayaUser.id,
      },
      {
        key: 'approval_rules',
        value: {
          requireApprovalForCancellation: true,
          requireApprovalForRefund: true,
          requireApprovalForReturn: true,
          requireApprovalForAddressChange: true,
          requireApprovalForPaymentAdjustment: true,
          requireApprovalForCompensation: true,
          agentRefundLimitDollars: 500,
          adminRequiredAboveDollars: 500,
        },
        updatedByUserId: mayaUser.id,
      },
    ])
    .onConflictDoNothing();

  // 10. Notifications
  await db.insert(notifications).values([
    {
      recipientRole: 'admin',
      title: 'Critical approval: Order cancellation ORD-10063',
      body: 'APR-3002 ($685.00) exceeds standard agent limit and awaits administrator sign-off.',
      type: 'approval_needed',
      entityType: 'approval_request',
      entityId: apr2.id,
    },
    {
      recipientRole: 'agent',
      title: 'Refund review pending: ORD-10042',
      body: 'APR-3001 ($249.00) submitted for Elena Roberts.',
      type: 'approval_needed',
      entityType: 'approval_request',
      entityId: apr1.id,
    },
    {
      recipientRole: 'agent',
      title: 'Address change pending: ORD-10074',
      body: 'APR-3003 requested by Priya Nair prior to warehouse dispatch.',
      type: 'approval_needed',
      entityType: 'approval_request',
      entityId: apr3.id,
    },
  ]);

  // 11. Audit Logs
  await db.insert(auditLogs).values([
    {
      actorEmail: 'ai-agent@cleardesk.internal',
      actorRole: 'ai',
      action: 'approval.created',
      resourceType: 'approval_request',
      resourceId: apr1.requestCode,
      status: 'success',
      metadata: { orderNumber: 'ORD-10042', amountCents: 24900, riskLevel: 'high' },
    },
    {
      actorEmail: 'ai-agent@cleardesk.internal',
      actorRole: 'ai',
      action: 'approval.created',
      resourceType: 'approval_request',
      resourceId: apr2.requestCode,
      status: 'success',
      metadata: { orderNumber: 'ORD-10063', amountCents: 68500, riskLevel: 'critical' },
    },
    {
      actorUserId: marcusUser.id,
      actorEmail: marcusUser.email,
      actorRole: 'agent',
      action: 'approval.approved',
      resourceType: 'approval_request',
      resourceId: apr4.requestCode,
      status: 'success',
      metadata: { orderNumber: 'ORD-10081', refundedAmountCents: 32000, referenceId: 'REF-812044' },
    },
    {
      actorUserId: mayaUser.id,
      actorEmail: mayaUser.email,
      actorRole: 'agent',
      action: 'approval.rejected',
      resourceType: 'approval_request',
      resourceId: apr5.requestCode,
      status: 'success',
      metadata: { reason: 'Exceeds goodwill policy when full refund is pending.' },
    },
  ]);

  console.log('Seed completed successfully.');
  return { seeded: true };
}

// Allow running directly via CLI: tsx src/db/seed.ts
if (import.meta.url === `file://${process.argv[1]}`) {
  seedDatabase(true)
    .then((res) => {
      console.log('Done:', res);
      process.exit(0);
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
