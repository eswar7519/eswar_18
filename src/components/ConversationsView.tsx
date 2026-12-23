import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Send, ArrowUpRight, CheckCircle2, Wrench, BookOpen } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import {
  type ConversationRecord,
  formatCurrency,
  formatDateTime,
  humanizeLabel,
} from '../types/api.ts';
import { UserAvatar } from './ui/ConfirmDialog.tsx';

export function ConversationsView({
  onInspectApproval,
  onToast,
}: {
  onInspectApproval: (approvalId: number) => void;
  onToast: (message: string, tone: 'success' | 'error' | 'info') => void;
}) {
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [replyText, setReplyText] = useState('');

  const { data: listData, isLoading } = useQuery<{ conversations: ConversationRecord[] }>({
    queryKey: ['conversations'],
    queryFn: async () => {
      const res = await authFetch('/api/conversations');
      if (!res.ok) throw new Error('Failed to load conversations.');
      return res.json();
    },
  });

  const conversations = listData?.conversations ?? [];
  const activeId = selectedId ?? conversations[0]?.id ?? null;

  const { data: detailData } = useQuery<{ conversation: ConversationRecord }>({
    queryKey: ['conversation-detail', activeId],
    enabled: Boolean(activeId),
    queryFn: async () => {
      const res = await authFetch(`/api/conversations/${activeId}`);
      if (!res.ok) throw new Error('Failed to load conversation.');
      return res.json();
    },
  });

  const active = detailData?.conversation ?? null;

  const replyMutation = useMutation({
    mutationFn: async () => {
      if (!activeId || !replyText.trim()) return;
      const res = await authFetch(`/api/conversations/${activeId}/reply`, {
        method: 'POST',
        body: JSON.stringify({ content: replyText.trim() }),
      });
      if (!res.ok) {
        const j = await res.json();
        throw new Error(j.error || 'Failed to send reply.');
      }
      return res.json();
    },
    onSuccess: () => {
      setReplyText('');
      qc.invalidateQueries({ queryKey: ['conversation-detail', activeId] });
      qc.invalidateQueries({ queryKey: ['conversations'] });
      onToast('Human agent reply delivered.', 'success');
    },
    onError: (err: Error) => onToast(err.message, 'error'),
  });

  const resolveMutation = useMutation({
    mutationFn: async (status: string) => {
      if (!activeId) return;
      const res = await authFetch(`/api/conversations/${activeId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error('Failed to update status.');
      return res.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['conversation-detail', activeId] });
      qc.invalidateQueries({ queryKey: ['conversations'] });
      onToast('Conversation status updated.', 'info');
    },
  });

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Live Conversations
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Monitor AI-handled threads, inspect verified tool calls and citations, and step in as a human agent.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden min-h-[580px]">
        {/* Thread list */}
        <div className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800 max-h-[640px] overflow-y-auto">
          {isLoading ? (
            <div className="p-4 space-y-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-14 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
              ))}
            </div>
          ) : conversations.length === 0 ? (
            <div className="p-6 text-sm text-slate-500 dark:text-slate-400 text-center">No conversations yet.</div>
          ) : (
            conversations.map((c) => {
              const selected = activeId === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedId(c.id)}
                  className={`w-full text-left p-4 transition-colors ${
                    selected ? 'bg-blue-50/70 dark:bg-blue-950/30' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <UserAvatar src={c.customer?.avatarUrl} name={c.customer?.name ?? 'User'} size={30} />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {c.customer?.name ?? 'Customer'}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {humanizeLabel(c.status)} · {c.detectedOrderNumber ?? c.conversationCode}
                      </div>
                    </div>
                  </div>
                  <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 line-clamp-2">{c.subject}</p>
                </button>
              );
            })
          )}
        </div>

        {/* Center Message Stream */}
        <div className="lg:col-span-6 flex flex-col border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 max-h-[640px]">
          {!active ? (
            <div className="flex-1 flex items-center justify-center p-10 text-sm text-slate-500 dark:text-slate-400">
              Select a conversation to view messages.
            </div>
          ) : (
            <>
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {active.subject}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {active.conversationCode} · {humanizeLabel(active.status)}
                  </div>
                </div>
                {active.status !== 'resolved' && (
                  <button
                    type="button"
                    onClick={() => resolveMutation.mutate('resolved')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    Mark Resolved
                  </button>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                {(active.messages ?? []).map((m) => (
                  <div
                    key={m.id}
                    className={`flex flex-col ${
                      m.senderType === 'customer' ? 'items-start' : 'items-end'
                    }`}
                  >
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mb-1 px-1">
                      {m.senderType === 'customer'
                        ? active.customer?.name ?? 'Customer'
                        : m.senderType === 'ai'
                          ? 'AI Support Agent'
                          : m.senderType === 'agent'
                            ? 'Human Agent'
                            : 'System'}
                      {' · '}
                      <span className="tabular-nums">{formatDateTime(m.createdAt)}</span>
                    </div>
                    <div
                      className={`max-w-[88%] rounded-xl px-4 py-2.5 text-sm leading-relaxed ${
                        m.senderType === 'customer'
                          ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                          : m.senderType === 'agent'
                            ? 'bg-blue-600 text-white'
                            : m.senderType === 'system'
                              ? 'bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-900/60'
                              : 'bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <p className="whitespace-pre-wrap">{m.content}</p>
                      {m.toolCalls && m.toolCalls.length > 0 && (
                        <div className="mt-2.5 pt-2 border-t border-slate-200/70 dark:border-slate-700/70 space-y-1">
                          {m.toolCalls.map((tc, i) => (
                            <div key={i} className="flex items-center gap-1.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                              <Wrench className="w-3 h-3 shrink-0" />
                              <span className="truncate">{tc.name}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      {m.citations && m.citations.length > 0 && (
                        <div className="mt-2 pt-2 border-t border-slate-200/70 dark:border-slate-700/70 space-y-1">
                          {m.citations.map((cit, i) => (
                            <div key={i} className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                              <BookOpen className="w-3 h-3 shrink-0" />
                              <span className="truncate">{cit.title}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  replyMutation.mutate();
                }}
                className="p-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2"
              >
                <input
                  type="text"
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder="Write a human agent reply..."
                  className="flex-1 px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
                <button
                  type="submit"
                  disabled={!replyText.trim() || replyMutation.isPending}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-50 whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  Send
                </button>
              </form>
            </>
          )}
        </div>

        {/* Right Context Panel */}
        <div className="lg:col-span-3 p-5 space-y-5 max-h-[640px] overflow-y-auto">
          {!active ? (
            <div className="text-xs text-slate-500 dark:text-slate-400">No thread selected.</div>
          ) : (
            <>
              <div>
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">Customer</h3>
                <div className="flex items-center gap-2.5">
                  <UserAvatar src={active.customer?.avatarUrl} name={active.customer?.name ?? 'User'} size={36} />
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {active.customer?.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {active.customer?.email}
                    </div>
                  </div>
                </div>
                <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  {active.customer?.customerCode} · {humanizeLabel(active.customer?.tier ?? 'standard')} tier
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                  Linked Approvals
                </h3>
                {(active.approvals ?? []).length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">No approval requests linked.</p>
                ) : (
                  <div className="space-y-2">
                    {(active.approvals ?? []).map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => onInspectApproval(a.id)}
                        className="w-full text-left p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                            {a.requestCode}
                          </span>
                          <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
                        </div>
                        <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                          {humanizeLabel(a.actionType)} · {humanizeLabel(a.status)}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                  Customer Orders
                </h3>
                <div className="space-y-2">
                  {(active.orders ?? []).map((o) => (
                    <div
                      key={o.id}
                      className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs"
                    >
                      <div className="flex items-center justify-between font-mono font-medium text-slate-900 dark:text-slate-100">
                        <span>{o.orderNumber}</span>
                        <span className="tabular-nums">{formatCurrency(o.subtotalCents)}</span>
                      </div>
                      <div className="mt-0.5 text-slate-500 dark:text-slate-400">
                        {humanizeLabel(o.status)} · {o.carrier ?? 'No carrier'}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
