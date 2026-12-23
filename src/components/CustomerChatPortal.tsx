import React, { useState, useRef, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Send,
  Paperclip,
  Plus,
  Clock,
  BookOpen,
  UserCheck,
  Package,
  Ticket,
  Wrench,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import {
  type ApprovalRecord,
  type AuthUser,
  type ConversationRecord,
  type CustomerRecord,
  type OrderRecord,
  type TicketRecord,
  formatCurrency,
  formatDateTime,
  humanizeLabel,
} from '../types/api.ts';
import { ConfirmDialog } from './ui/ConfirmDialog.tsx';

const QUICK_PROMPTS = [
  'Where is my order ORD-10051?',
  'What is your refund policy for defective headphones?',
  'I want to request a refund for ORD-10042 because the audio crackles.',
  'Can I cancel order ORD-10063 before it ships?',
];

export function CustomerChatPortal({
  user,
  onToast,
  onInspectApproval,
}: {
  user: AuthUser;
  onToast: (message: string, tone: 'success' | 'error' | 'info') => void;
  onInspectApproval?: (id: number) => void;
}) {
  const qc = useQueryClient();
  const isStaff = user.role !== 'customer';

  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(user.customerId);
  const [activeConvId, setActiveConvId] = useState<number | null>(null);
  const [inputText, setInputText] = useState('');
  const [attachments, setAttachments] = useState<Array<{ name: string; size: number; mimeType: string }>>([]);
  const [showTicketModal, setShowTicketModal] = useState(false);
  const [ticketForm, setTicketForm] = useState({ subject: '', description: '', orderNumber: '', priority: 'medium' });
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const { data: custList } = useQuery<{ customers: CustomerRecord[] }>({
    queryKey: ['customers-portal'],
    queryFn: async () => {
      const res = await authFetch('/api/customers');
      if (!res.ok) throw new Error('Failed to fetch customers.');
      return res.json();
    },
  });

  const effectiveCustomerId = selectedCustomerId ?? custList?.customers?.[0]?.id ?? null;

  const { data: convList } = useQuery<{ conversations: ConversationRecord[] }>({
    queryKey: ['conversations'],
    queryFn: async () => {
      const res = await authFetch('/api/conversations');
      if (!res.ok) throw new Error('Failed to fetch conversations.');
      return res.json();
    },
  });

  const customerConvs = (convList?.conversations ?? []).filter((c) =>
    effectiveCustomerId ? c.customerId === effectiveCustomerId : true,
  );
  const resolvedConvId = activeConvId ?? customerConvs[0]?.id ?? null;

  const { data: convDetail } = useQuery<{ conversation: ConversationRecord }>({
    queryKey: ['conversation-detail', resolvedConvId],
    enabled: Boolean(resolvedConvId),
    queryFn: async () => {
      const res = await authFetch(`/api/conversations/${resolvedConvId}`);
      if (!res.ok) throw new Error('Failed to load conversation.');
      return res.json();
    },
  });

  const { data: ordersData } = useQuery<{ orders: OrderRecord[] }>({
    queryKey: ['orders-portal'],
    queryFn: async () => {
      const res = await authFetch('/api/orders');
      if (!res.ok) throw new Error('Failed to fetch orders.');
      return res.json();
    },
  });

  const { data: ticketsData } = useQuery<{ tickets: TicketRecord[] }>({
    queryKey: ['tickets'],
    queryFn: async () => {
      const res = await authFetch('/api/tickets');
      if (!res.ok) throw new Error('Failed to fetch tickets.');
      return res.json();
    },
  });

  const { data: approvalsData } = useQuery<{ approvals: ApprovalRecord[] }>({
    queryKey: ['approvals', 'all'],
    queryFn: async () => {
      const res = await authFetch('/api/approvals?status=all');
      if (!res.ok) throw new Error('Failed to fetch approvals.');
      return res.json();
    },
  });

  const customerOrders = (ordersData?.orders ?? []).filter((o) =>
    effectiveCustomerId ? o.customerId === effectiveCustomerId : true,
  );
  const customerTickets = (ticketsData?.tickets ?? []).filter((t) =>
    effectiveCustomerId ? t.customerId === effectiveCustomerId : true,
  );
  const pendingCustomerApprovals = (approvalsData?.approvals ?? []).filter(
    (a) =>
      (!effectiveCustomerId || a.customerId === effectiveCustomerId) &&
      (a.status === 'pending' || a.status === 'info_requested'),
  );

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [convDetail?.conversation?.messages?.length]);

  const sendMutation = useMutation({
    mutationFn: async (messageToSend: string) => {
      const res = await authFetch('/api/chat', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: activeConvId ?? undefined,
          customerId: effectiveCustomerId ?? undefined,
          message: messageToSend,
          attachments: attachments.length ? attachments : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to send message.');
      return json;
    },
    onSuccess: (data) => {
      setInputText('');
      setAttachments([]);
      if (data.conversationId) setActiveConvId(data.conversationId);
      qc.invalidateQueries({ queryKey: ['conversations'] });
      qc.invalidateQueries({ queryKey: ['conversation-detail', data.conversationId] });
      qc.invalidateQueries({ queryKey: ['approvals'] });
      qc.invalidateQueries({ queryKey: ['tickets'] });
      qc.invalidateQueries({ queryKey: ['analytics'] });
      if (data.createdApprovals?.length) {
        onToast('Your request has been submitted and is awaiting human support review.', 'info');
      }
    },
    onError: (err: Error) => onToast(err.message, 'error'),
  });

  const escalateMutation = useMutation({
    mutationFn: async () => {
      if (!resolvedConvId) throw new Error('Start a conversation first.');
      const res = await authFetch(`/api/conversations/${resolvedConvId}/escalate`, { method: 'POST' });
      if (!res.ok) throw new Error('Could not escalate conversation.');
      return res.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['conversation-detail', resolvedConvId] });
      qc.invalidateQueries({ queryKey: ['conversations'] });
      onToast('Escalated to a human support specialist.', 'success');
    },
    onError: (err: Error) => onToast(err.message, 'error'),
  });

  const ticketMutation = useMutation({
    mutationFn: async () => {
      const res = await authFetch('/api/tickets', {
        method: 'POST',
        body: JSON.stringify({
          ...ticketForm,
          customerId: effectiveCustomerId ?? undefined,
          conversationId: resolvedConvId ?? undefined,
          orderNumber: ticketForm.orderNumber.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to create ticket.');
      return json;
    },
    onSuccess: (json) => {
      setShowTicketModal(false);
      setTicketForm({ subject: '', description: '', orderNumber: '', priority: 'medium' });
      qc.invalidateQueries({ queryKey: ['tickets'] });
      onToast(`Support ticket ${json.ticket?.ticketNumber} created.`, 'success');
    },
    onError: (err: Error) => onToast(err.message, 'error'),
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() || sendMutation.isPending) return;
    sendMutation.mutate(inputText.trim());
  };

  const detectedOrder = inputText.match(/\b(ORD-\d{4,6})\b/i)?.[1]?.toUpperCase();

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {isStaff ? 'Customer Support Chat Simulator' : 'Customer Support'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Real-time AI assistant grounded in your policy knowledge base with human approval for sensitive actions.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {isStaff && (custList?.customers?.length ?? 0) > 0 && (
            <select
              value={effectiveCustomerId ?? ''}
              onChange={(e) => {
                setSelectedCustomerId(Number(e.target.value));
                setActiveConvId(null);
              }}
              aria-label="Select customer context"
              className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            >
              {(custList?.customers ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  Act as: {c.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => setActiveConvId(null)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            New Chat
          </button>
          <button
            type="button"
            onClick={() => setShowTicketModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 whitespace-nowrap"
          >
            <Ticket className="w-3.5 h-3.5" />
            Create Ticket
          </button>
        </div>
      </div>

      {/* Pending approval banner */}
      {pendingCustomerApprovals.length > 0 && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/30 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm text-amber-900 dark:text-amber-200">
          <div className="flex items-start gap-2.5">
            <Clock className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <span>
              Your {humanizeLabel(pendingCustomerApprovals[0].actionType).toLowerCase()} request (
              <span className="font-mono font-medium">{pendingCustomerApprovals[0].requestCode}</span>) has been
              submitted and is awaiting review by our support team.
            </span>
          </div>
          {isStaff && onInspectApproval && (
            <button
              type="button"
              onClick={() => onInspectApproval(pendingCustomerApprovals[0].id)}
              className="text-xs font-semibold text-amber-800 dark:text-amber-300 hover:underline whitespace-nowrap shrink-0"
            >
              Open in Approval Queue
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Chat Panel */}
        <div className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col h-[580px] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {convDetail?.conversation?.subject ?? 'New Support Conversation'}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                AI Support Agent · Verified order lookups & policy search
              </div>
            </div>
            {resolvedConvId && (
              <button
                type="button"
                onClick={() => escalateMutation.mutate()}
                disabled={escalateMutation.isPending}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <UserCheck className="w-3.5 h-3.5" />
                Request Human
              </button>
            )}
          </div>

          <div ref={scrollRef} className="flex-1 overflow-y-auto p-5 space-y-4">
            {!convDetail?.conversation?.messages?.length ? (
              <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto">
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  How can we help today?
                </h3>
                <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
                  Ask about an order, delivery status, warranty, or request a refund or cancellation.
                </p>
                <div className="mt-5 grid grid-cols-1 gap-2 w-full">
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => setInputText(q)}
                      className="text-left text-xs px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              convDetail.conversation.messages.map((m) => (
                <div key={m.id} className={`flex flex-col ${m.senderType === 'customer' ? 'items-end' : 'items-start'}`}>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mb-1 px-1">
                    {m.senderType === 'customer'
                      ? 'You'
                      : m.senderType === 'agent'
                        ? 'Support Specialist'
                        : m.senderType === 'system'
                          ? 'System'
                          : 'AI Support Agent'}
                    {' · '}
                    <span className="tabular-nums">{formatDateTime(m.createdAt)}</span>
                  </div>
                  <div
                    className={`max-w-[85%] rounded-xl px-4 py-2.5 text-sm leading-relaxed ${
                      m.senderType === 'customer'
                        ? 'bg-blue-600 text-white'
                        : m.senderType === 'agent'
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-100 border border-emerald-200 dark:border-emerald-900'
                          : m.senderType === 'system'
                            ? 'bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-900'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    <p className="whitespace-pre-wrap">{m.content}</p>
                    {m.attachments && m.attachments.length > 0 && (
                      <div className="mt-2 pt-2 border-t border-white/20 text-[11px] opacity-90">
                        Attached: {m.attachments.map((a) => a.name).join(', ')}
                      </div>
                    )}
                    {m.citations && m.citations.length > 0 && (
                      <div className="mt-2 pt-2 border-t border-slate-300/60 dark:border-slate-700 space-y-1">
                        {m.citations.map((c, idx) => (
                          <div key={idx} className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                            <BookOpen className="w-3 h-3 shrink-0" />
                            <span className="truncate">Source: {c.title}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {isStaff && m.toolCalls && m.toolCalls.length > 0 && (
                      <div className="mt-2 pt-2 border-t border-slate-300/60 dark:border-slate-700 space-y-0.5">
                        {m.toolCalls.map((tc, idx) => (
                          <div key={idx} className="flex items-center gap-1.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            <Wrench className="w-3 h-3 shrink-0" />
                            <span>{tc.name}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
            {sendMutation.isPending && (
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 px-1">
                <span className="inline-block w-2 h-2 rounded-full bg-blue-500 animate-pulse" />
                AI Support Agent is checking your account and policy docs...
              </div>
            )}
          </div>

          <form onSubmit={handleSubmit} className="p-3.5 border-t border-slate-200 dark:border-slate-800 space-y-2">
            {(detectedOrder || attachments.length > 0) && (
              <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-400 px-1 flex-wrap">
                {detectedOrder && (
                  <span className="font-mono text-blue-600 dark:text-blue-400">
                    Detected order: {detectedOrder}
                  </span>
                )}
                {attachments.map((att, idx) => (
                  <span key={idx} className="flex items-center gap-1">
                    {att.name}
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-red-500 ml-1"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="flex items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    setAttachments((prev) => [...prev, { name: file.name, size: file.size, mimeType: file.type || 'application/octet-stream' }]);
                  }
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                aria-label="Attach file"
              >
                <Paperclip className="w-4 h-4" />
              </button>
              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder="Type your message (e.g., Where is ORD-10051?)..."
                className="flex-1 px-3.5 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
              <button
                type="submit"
                disabled={!inputText.trim() || sendMutation.isPending}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-50 whitespace-nowrap"
              >
                <Send className="w-4 h-4" />
                Send
              </button>
            </div>
          </form>
        </div>

        {/* Right Side: Orders + History + Tickets */}
        <div className="lg:col-span-4 space-y-5">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
              <Package className="w-4 h-4 text-slate-500" />
              Orders
            </div>
            <div className="space-y-3">
              {customerOrders.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">No orders found.</p>
              ) : (
                customerOrders.slice(0, 4).map((o) => (
                  <div key={o.id} className="pb-3 border-b last:border-b-0 last:pb-0 border-slate-200 dark:border-slate-800 text-xs">
                    <div className="flex items-center justify-between font-mono font-medium text-slate-900 dark:text-slate-100">
                      <span>{o.orderNumber}</span>
                      <span className="tabular-nums">{formatCurrency(o.subtotalCents)}</span>
                    </div>
                    <div className="mt-1 text-slate-600 dark:text-slate-400">
                      {humanizeLabel(o.status)} · {o.estimatedDelivery ?? o.carrier ?? 'Processing'}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">Recent Conversations</h3>
            <div className="space-y-2">
              {customerConvs.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">Start a new chat above.</p>
              ) : (
                customerConvs.slice(0, 5).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setActiveConvId(c.id)}
                    className={`w-full text-left px-3 py-2 rounded-lg text-xs transition-colors ${
                      resolvedConvId === c.id
                        ? 'bg-blue-50 dark:bg-blue-950/30 text-blue-900 dark:text-blue-200 font-medium'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <div className="truncate">{c.subject}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {humanizeLabel(c.status)} · {formatDateTime(c.lastMessageAt)}
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">Support Tickets</h3>
            <div className="space-y-2.5">
              {customerTickets.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">No tickets opened yet.</p>
              ) : (
                customerTickets.slice(0, 4).map((t) => (
                  <div key={t.id} className="text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-slate-900 dark:text-slate-100">{t.ticketNumber}</span>
                      <span className="text-slate-500 dark:text-slate-400">{humanizeLabel(t.status)}</span>
                    </div>
                    <div className="text-slate-600 dark:text-slate-400 truncate mt-0.5">{t.subject}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Create Ticket Dialog */}
      <ConfirmDialog
        open={showTicketModal}
        title="Create Support Ticket"
        description="Open a tracked support ticket linked to your account."
        confirmLabel="Submit Ticket"
        isPending={ticketMutation.isPending}
        onConfirm={() => ticketMutation.mutate()}
        onCancel={() => setShowTicketModal(false)}
      >
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Subject</label>
            <input
              type="text"
              value={ticketForm.subject}
              onChange={(e) => setTicketForm((f) => ({ ...f, subject: e.target.value }))}
              placeholder="e.g., Missing cable from order"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Order ID (optional)</label>
              <input
                type="text"
                value={ticketForm.orderNumber}
                onChange={(e) => setTicketForm((f) => ({ ...f, orderNumber: e.target.value }))}
                placeholder="ORD-10042"
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Priority</label>
              <select
                value={ticketForm.priority}
                onChange={(e) => setTicketForm((f) => ({ ...f, priority: e.target.value }))}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Description</label>
            <textarea
              rows={3}
              value={ticketForm.description}
              onChange={(e) => setTicketForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="Describe the issue clearly..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>
      </ConfirmDialog>
    </div>
  );
}
