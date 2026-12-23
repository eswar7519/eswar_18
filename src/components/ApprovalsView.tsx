import React, { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Search, CheckCircle2, XCircle, PencilLine, HelpCircle, ShieldAlert } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import {
  type ApprovalRecord,
  formatCurrency,
  formatDateTime,
  humanizeLabel,
} from '../types/api.ts';
import { ConfirmDialog, UserAvatar } from './ui/ConfirmDialog.tsx';

export function ApprovalsView({
  initialSelectedId,
  onToast,
}: {
  initialSelectedId?: number | null;
  onToast: (message: string, tone: 'success' | 'error' | 'info') => void;
}) {
  const qc = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected' | 'info_requested'>('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(initialSelectedId ?? null);

  const [dialogMode, setDialogMode] = useState<'approve' | 'reject' | 'edit' | 'info' | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [editedResponse, setEditedResponse] = useState('');
  const [editedAmountDollars, setEditedAmountDollars] = useState('');

  useEffect(() => {
    if (initialSelectedId) setSelectedId(initialSelectedId);
  }, [initialSelectedId]);

  const { data: listData, isLoading } = useQuery<{ approvals: ApprovalRecord[] }>({
    queryKey: ['approvals', statusFilter],
    queryFn: async () => {
      const res = await authFetch(`/api/approvals?status=${statusFilter}`);
      if (!res.ok) throw new Error('Failed to load approval requests.');
      return res.json();
    },
  });

  const approvals = (listData?.approvals ?? []).filter((a) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      a.requestCode.toLowerCase().includes(q) ||
      (a.customer?.name ?? '').toLowerCase().includes(q) ||
      (a.customer?.email ?? '').toLowerCase().includes(q) ||
      (a.order?.orderNumber ?? '').toLowerCase().includes(q) ||
      a.actionType.toLowerCase().includes(q)
    );
  });

  const activeId = selectedId ?? approvals[0]?.id ?? null;

  const { data: detailData } = useQuery<{ approval: ApprovalRecord }>({
    queryKey: ['approval-detail', activeId],
    enabled: Boolean(activeId),
    queryFn: async () => {
      const res = await authFetch(`/api/approvals/${activeId}`);
      if (!res.ok) throw new Error('Failed to load approval detail.');
      return res.json();
    },
  });

  const active = detailData?.approval ?? approvals.find((a) => a.id === activeId) ?? null;

  const openAction = (mode: 'approve' | 'reject' | 'edit' | 'info') => {
    if (!active) return;
    setDecisionNote('');
    setEditedResponse(active.proposedResponse);
    setEditedAmountDollars(active.amountCents > 0 ? (active.amountCents / 100).toFixed(2) : '');
    setDialogMode(mode);
  };

  const decisionMutation = useMutation({
    mutationFn: async () => {
      if (!active || !dialogMode) throw new Error('No request selected.');
      const endpointMap = {
        approve: `/api/approvals/${active.id}/approve`,
        reject: `/api/approvals/${active.id}/reject`,
        edit: `/api/approvals/${active.id}/edit-and-approve`,
        info: `/api/approvals/${active.id}/request-info`,
      };
      const payload: Record<string, unknown> = { decisionNote };
      if (dialogMode === 'edit' || dialogMode === 'reject') {
        payload['editedResponse'] = editedResponse;
      }
      if (dialogMode === 'edit' && editedAmountDollars.trim() !== '') {
        const parsed = Number(editedAmountDollars);
        if (!Number.isNaN(parsed) && parsed >= 0) {
          payload['editedAmountCents'] = Math.round(parsed * 100);
        }
      }
      const res = await authFetch(endpointMap[dialogMode], {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Action failed.');
      return json;
    },
    onSuccess: () => {
      const verb =
        dialogMode === 'approve'
          ? 'approved and executed'
          : dialogMode === 'reject'
            ? 'rejected'
            : dialogMode === 'edit'
              ? 'updated, approved, and executed'
              : 'sent back for additional details';
      onToast(`Request ${active?.requestCode} ${verb}.`, 'success');
      setDialogMode(null);
      qc.invalidateQueries({ queryKey: ['approvals'] });
      qc.invalidateQueries({ queryKey: ['approval-detail', active?.id] });
      qc.invalidateQueries({ queryKey: ['analytics'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['conversations'] });
      qc.invalidateQueries({ queryKey: ['audit-logs'] });
    },
    onError: (err: Error) => {
      onToast(err.message, 'error');
    },
  });

  const canDecide = active && (active.status === 'pending' || active.status === 'info_requested');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Human Approval Queue
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Sensitive customer actions proposed by the AI agent cannot execute until atomically approved here.
        </p>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 self-start overflow-x-auto">
          {(['all', 'pending', 'info_requested', 'approved', 'rejected'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                statusFilter === tab
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {tab === 'info_requested' ? 'Needs Info' : humanizeLabel(tab)}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search request, customer, order..."
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
        </div>
      </div>

      {/* Master-Detail Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left List */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden divide-y divide-slate-200 dark:divide-slate-800">
          {isLoading ? (
            <div className="p-6 space-y-4">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-16 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
              ))}
            </div>
          ) : approvals.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No approval requests match this filter.
            </div>
          ) : (
            approvals.map((item) => {
              const isSelected = active?.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className={`w-full text-left p-4 transition-colors ${
                    isSelected
                      ? 'bg-blue-50/70 dark:bg-blue-950/30'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {item.requestCode}
                    </span>
                    <span
                      className={`text-xs font-medium ${
                        item.status === 'approved'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : item.status === 'rejected' || item.status === 'failed'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {humanizeLabel(item.status)}
                    </span>
                  </div>
                  <div className="mt-1.5 text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {humanizeLabel(item.actionType)}
                    {item.amountCents > 0 ? ` — ${formatCurrency(item.amountCents)}` : ''}
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 flex-wrap">
                    <span>{item.customer?.name ?? 'Customer'}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{item.order?.orderNumber ?? 'No order'}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        item.riskLevel === 'critical' || item.riskLevel === 'high'
                          ? 'text-red-600 dark:text-red-400 font-medium'
                          : ''
                      }
                    >
                      {humanizeLabel(item.riskLevel)} risk
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Right Detail Panel */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          {!active ? (
            <div className="p-12 text-center text-sm text-slate-500 dark:text-slate-400">
              Select an approval request to inspect order details, AI recommendation, and execution history.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {/* Header */}
              <div className="p-6 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <UserAvatar src={active.customer?.avatarUrl} name={active.customer?.name ?? 'Customer'} size={42} />
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                        {humanizeLabel(active.actionType)}
                      </h2>
                      <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                        {active.requestCode}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-slate-600 dark:text-slate-400 flex items-center gap-2 flex-wrap">
                      <span>{active.customer?.name}</span>
                      <span aria-hidden="true">·</span>
                      <span>{active.customer?.email}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatDateTime(active.createdAt)}</span>
                    </div>
                  </div>
                </div>
                <div className="text-left sm:text-right shrink-0">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Status · Risk</div>
                  <div className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    <span
                      className={
                        active.status === 'approved'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : active.status === 'rejected' || active.status === 'failed'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-amber-600 dark:text-amber-400'
                      }
                    >
                      {humanizeLabel(active.status)}
                    </span>
                    <span className="mx-1.5 text-slate-300 dark:text-slate-700">/</span>
                    <span
                      className={
                        active.riskLevel === 'critical' || active.riskLevel === 'high'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-700 dark:text-slate-300'
                      }
                    >
                      {humanizeLabel(active.riskLevel)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Order Snapshot */}
              {active.order && (
                <div className="px-6 py-4 grid grid-cols-2 sm:grid-cols-4 gap-4 bg-slate-50/70 dark:bg-slate-800/30">
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Order ID</div>
                    <div className="mt-0.5 font-mono text-sm font-medium text-slate-900 dark:text-slate-100">
                      {active.order.orderNumber}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Order Status</div>
                    <div className="mt-0.5 text-sm font-medium text-slate-900 dark:text-slate-100">
                      {humanizeLabel(active.order.status)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Order Total</div>
                    <div className="mt-0.5 font-mono tabular-nums text-sm font-medium text-slate-900 dark:text-slate-100">
                      {formatCurrency(active.order.subtotalCents)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Requested Amount</div>
                    <div className="mt-0.5 font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {active.amountCents > 0 ? formatCurrency(active.amountCents) : 'No charge'}
                    </div>
                  </div>
                </div>
              )}

              {/* Content Sections */}
              <div className="p-6 space-y-5">
                <div>
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Customer’s Original Message
                  </h3>
                  <p className="mt-1.5 text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                    “{active.originalMessage}”
                  </p>
                </div>

                <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    AI Analysis & Recommendation
                  </h3>
                  <p className="mt-1.5 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                    {active.aiRecommendation}
                  </p>
                </div>

                <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Proposed Customer Response
                  </h3>
                  <p className="mt-1.5 text-sm text-slate-800 dark:text-slate-200 leading-relaxed bg-slate-50 dark:bg-slate-800/40 rounded-lg p-3.5 border border-slate-200/80 dark:border-slate-700/70">
                    {active.proposedResponse}
                  </p>
                </div>

                {active.actionType === 'address_change' && active.proposedPayload?.['newAddress'] ? (
                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800 text-sm">
                    <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      Proposed Shipping Address Update
                    </h3>
                    <p className="mt-1 text-slate-800 dark:text-slate-200">
                      {String(active.proposedPayload['newAddress'])}
                    </p>
                  </div>
                ) : null}

                {active.executionResult && (
                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                    <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      Execution Result
                    </h3>
                    <pre className="mt-1.5 text-xs font-mono bg-slate-100 dark:bg-slate-800 rounded-lg p-3 overflow-x-auto text-slate-800 dark:text-slate-200">
                      {JSON.stringify(active.executionResult, null, 2)}
                    </pre>
                  </div>
                )}

                {active.reviewer && (
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Reviewed by <span className="font-medium text-slate-700 dark:text-slate-300">{active.reviewer.fullName}</span>
                    {active.reviewedAt ? ` on ${formatDateTime(active.reviewedAt)}` : ''}
                    {active.decisionNote ? ` · “${active.decisionNote}”` : ''}
                  </div>
                )}

                {/* Decision Buttons */}
                {canDecide ? (
                  <div className="pt-5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => openAction('approve')}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium transition-colors whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Approve and Execute
                    </button>
                    <button
                      type="button"
                      onClick={() => openAction('edit')}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors whitespace-nowrap"
                    >
                      <PencilLine className="w-4 h-4" />
                      Edit and Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => openAction('reject')}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-red-200 dark:border-red-900/70 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-sm font-medium transition-colors whitespace-nowrap"
                    >
                      <XCircle className="w-4 h-4" />
                      Reject
                    </button>
                    <button
                      type="button"
                      onClick={() => openAction('info')}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-medium transition-colors whitespace-nowrap"
                    >
                      <HelpCircle className="w-4 h-4" />
                      Request Info
                    </button>
                  </div>
                ) : (
                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    This request is finalized ({active.status}). Duplicate execution is locked by the backend.
                  </div>
                )}

                {/* Event Timeline */}
                {active.events && active.events.length > 0 && (
                  <div className="pt-5 border-t border-slate-200 dark:border-slate-800">
                    <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-3">
                      Audit Event Timeline
                    </h3>
                    <ol className="space-y-2.5">
                      {active.events.map((ev) => (
                        <li key={ev.id} className="flex items-start justify-between gap-4 text-xs">
                          <div>
                            <span className="font-medium text-slate-800 dark:text-slate-200">
                              {humanizeLabel(ev.eventType)}
                            </span>
                            <span className="mx-1.5 text-slate-400">·</span>
                            <span className="text-slate-500 dark:text-slate-400">{ev.actorType}</span>
                          </div>
                          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {formatDateTime(ev.createdAt)}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Confirmation Dialog */}
      <ConfirmDialog
        open={dialogMode !== null}
        title={
          dialogMode === 'approve'
            ? `Approve and execute ${active?.requestCode}?`
            : dialogMode === 'reject'
              ? `Reject ${active?.requestCode}?`
              : dialogMode === 'edit'
                ? `Edit and approve ${active?.requestCode}`
                : `Request more information for ${active?.requestCode}`
        }
        description={
          dialogMode === 'approve'
            ? `This will atomically execute ${humanizeLabel(active?.actionType ?? '')}${active?.amountCents ? ` for ${formatCurrency(active.amountCents)}` : ''} on ${active?.order?.orderNumber ?? 'the customer account'} and send the response to the customer.`
            : dialogMode === 'reject'
              ? 'No business mutation will occur. The customer will receive the rejection message below.'
              : dialogMode === 'edit'
                ? 'Adjust the response or amount before atomically executing this action.'
                : 'Pause approval and ask the customer for additional verification details in the chat thread.'
        }
        confirmLabel={
          dialogMode === 'approve'
            ? 'Confirm & Execute'
            : dialogMode === 'reject'
              ? 'Confirm Rejection'
              : dialogMode === 'edit'
                ? 'Save, Approve & Execute'
                : 'Send Request'
        }
        confirmTone={dialogMode === 'reject' ? 'danger' : dialogMode === 'approve' ? 'success' : 'primary'}
        isPending={decisionMutation.isPending}
        onConfirm={() => decisionMutation.mutate()}
        onCancel={() => setDialogMode(null)}
      >
        <div className="space-y-3">
          {dialogMode === 'edit' && active && active.amountCents > 0 && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Approved Amount (USD)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={editedAmountDollars}
                onChange={(e) => setEditedAmountDollars(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
          )}
          {(dialogMode === 'edit' || dialogMode === 'reject') && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Message Sent to Customer
              </label>
              <textarea
                rows={3}
                value={editedResponse}
                onChange={(e) => setEditedResponse(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              {dialogMode === 'info' ? 'Question for Customer' : 'Internal Decision Note'}
            </label>
            <textarea
              rows={2}
              value={decisionNote}
              onChange={(e) => setDecisionNote(e.target.value)}
              placeholder={
                dialogMode === 'info'
                  ? 'e.g., Could you confirm the last 4 digits of the delivery ZIP code?'
                  : 'Document the policy check or reason for this decision...'
              }
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>
      </ConfirmDialog>
    </div>
  );
}
