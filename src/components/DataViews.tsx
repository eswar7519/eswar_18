import React, { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Search, Plus, Save } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import {
  type AgentRecord,
  type AuditLogRecord,
  type AuthUser,
  type CustomerRecord,
  type OrderRecord,
  type TicketRecord,
  formatCurrency,
  formatDateTime,
  humanizeLabel,
} from '../types/api.ts';
import { ConfirmDialog, UserAvatar } from './ui/ConfirmDialog.tsx';

export function CustomersView() {
  const [search, setSearch] = useState('');
  const { data, isLoading } = useQuery<{ customers: CustomerRecord[] }>({
    queryKey: ['customers', search],
    queryFn: async () => {
      const res = await authFetch(`/api/customers?search=${encodeURIComponent(search)}`);
      if (!res.ok) throw new Error('Failed to load customers.');
      return res.json();
    },
  });

  const rows = data?.customers ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Customers
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Customer accounts, order volume, and support tier details.
          </p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, email, code..."
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
          />
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-5">Customer</th>
                <th className="py-3 px-4">Code</th>
                <th className="py-3 px-4">Tier</th>
                <th className="py-3 px-4 text-right">Orders</th>
                <th className="py-3 px-4 text-right">Total Spent</th>
                <th className="py-3 px-5 text-right">Joined</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {isLoading ? (
                <tr><td colSpan={6} className="py-10 text-center text-slate-500">Loading customers...</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={6} className="py-10 text-center text-slate-500">No customers found.</td></tr>
              ) : (
                rows.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-5">
                      <div className="flex items-center gap-3">
                        <UserAvatar src={c.avatarUrl} name={c.name} size={32} />
                        <div>
                          <div className="font-medium text-slate-900 dark:text-slate-100">{c.name}</div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">{c.email}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-400">{c.customerCode}</td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300">{humanizeLabel(c.tier)}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">{c.orderCount ?? 0}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {formatCurrency(c.calculatedSpentCents ?? c.totalSpentCents)}
                    </td>
                    <td className="py-3 px-5 text-right text-xs tabular-nums text-slate-500 dark:text-slate-400">
                      {formatDateTime(c.createdAt)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function OrdersView() {
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');

  const { data, isLoading } = useQuery<{ orders: OrderRecord[] }>({
    queryKey: ['orders', statusFilter, search],
    queryFn: async () => {
      const res = await authFetch(`/api/orders?status=${statusFilter}&search=${encodeURIComponent(search)}`);
      if (!res.ok) throw new Error('Failed to load orders.');
      return res.json();
    },
  });

  const rows = data?.orders ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Orders
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Verified order status, shipment tracking, and executed refund totals.
        </p>
      </div>

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 overflow-x-auto self-start">
          {['all', 'processing', 'confirmed', 'shipped', 'delivered', 'cancelled', 'refunded'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {humanizeLabel(st)}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Order ID or tracking..."
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
          />
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-5">Order ID</th>
                <th className="py-3 px-4">Customer</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Shipping</th>
                <th className="py-3 px-4 text-right">Total</th>
                <th className="py-3 px-5 text-right">Refunded</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {isLoading ? (
                <tr><td colSpan={6} className="py-10 text-center text-slate-500">Loading orders...</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={6} className="py-10 text-center text-slate-500">No orders match your filter.</td></tr>
              ) : (
                rows.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-5 font-mono text-xs font-medium text-slate-900 dark:text-slate-100">
                      {o.orderNumber}
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300">{o.customer?.name ?? '—'}</td>
                    <td className="py-3 px-4">
                      <span
                        className={`text-xs font-medium ${
                          o.status === 'delivered'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : o.status === 'cancelled' || o.status === 'refunded'
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {humanizeLabel(o.status)}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400">
                      {o.carrier ?? 'Pending'} · {o.estimatedDelivery ?? 'TBD'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {formatCurrency(o.subtotalCents)}
                    </td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {o.refundedCents > 0 ? formatCurrency(o.refundedCents) : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function AgentsView({
  user,
  onToast,
}: {
  user: AuthUser;
  onToast: (message: string, tone: 'success' | 'error' | 'info') => void;
}) {
  const qc = useQueryClient();
  const isAdmin = user.role === 'admin';
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({
    displayName: '',
    email: '',
    department: 'Order Operations',
    maxApprovalDollars: '500',
    role: 'agent' as 'agent' | 'admin',
  });

  const { data, isLoading } = useQuery<{ agents: AgentRecord[] }>({
    queryKey: ['agents'],
    queryFn: async () => {
      const res = await authFetch('/api/agents');
      if (!res.ok) throw new Error('Failed to fetch agents.');
      return res.json();
    },
  });

  const addMutation = useMutation({
    mutationFn: async () => {
      const res = await authFetch('/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          displayName: form.displayName,
          email: form.email,
          department: form.department,
          maxApprovalDollars: Number(form.maxApprovalDollars) || 500,
          role: form.role,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to add agent.');
      return json;
    },
    onSuccess: () => {
      setShowAdd(false);
      setForm({ displayName: '', email: '', department: 'Order Operations', maxApprovalDollars: '500', role: 'agent' });
      qc.invalidateQueries({ queryKey: ['agents'] });
      onToast('Support agent saved.', 'success');
    },
    onError: (err: Error) => onToast(err.message, 'error'),
  });

  const agents = data?.agents ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Support Agents
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Manage team roles and per-agent spending approval caps enforced on the backend.
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium whitespace-nowrap self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            Add Agent
          </button>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-5">Agent</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Department</th>
                <th className="py-3 px-4">Availability</th>
                <th className="py-3 px-4 text-right">Approval Cap</th>
                <th className="py-3 px-5 text-right">Handled</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {isLoading ? (
                <tr><td colSpan={6} className="py-10 text-center text-slate-500">Loading agents...</td></tr>
              ) : (
                agents.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-5">
                      <div className="flex items-center gap-3">
                        <UserAvatar src={a.avatarUrl} name={a.displayName} size={32} />
                        <div>
                          <div className="font-medium text-slate-900 dark:text-slate-100">{a.displayName}</div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">{a.email}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300">{humanizeLabel(a.role ?? 'agent')}</td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-400">{a.department}</td>
                    <td className="py-3 px-4 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                      {humanizeLabel(a.status)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {formatCurrency(a.maxApprovalCents)}
                    </td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {a.handledCount}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmDialog
        open={showAdd}
        title="Add or Update Support Agent"
        description="Assign role permissions and maximum autonomous approval value."
        confirmLabel="Save Agent"
        isPending={addMutation.isPending}
        onConfirm={() => addMutation.mutate()}
        onCancel={() => setShowAdd(false)}
      >
        <div className="space-y-3">
          <input
            type="text"
            placeholder="Full Name"
            value={form.displayName}
            onChange={(e) => setForm((f) => ({ ...f, displayName: e.target.value }))}
            className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
          />
          <input
            type="email"
            placeholder="agent@company.com"
            value={form.email}
            onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
            className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
          />
          <div className="grid grid-cols-3 gap-3">
            <input
              type="text"
              placeholder="Department"
              value={form.department}
              onChange={(e) => setForm((f) => ({ ...f, department: e.target.value }))}
              className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            />
            <input
              type="number"
              placeholder="Cap ($)"
              value={form.maxApprovalDollars}
              onChange={(e) => setForm((f) => ({ ...f, maxApprovalDollars: e.target.value }))}
              className="px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            />
            <select
              value={form.role}
              onChange={(e) => setForm((f) => ({ ...f, role: e.target.value as 'agent' | 'admin' }))}
              className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            >
              <option value="agent">Agent</option>
              <option value="admin">Admin</option>
            </select>
          </div>
        </div>
      </ConfirmDialog>
    </div>
  );
}

export function SettingsView({
  user,
  onToast,
}: {
  user: AuthUser;
  onToast: (message: string, tone: 'success' | 'error' | 'info') => void;
}) {
  const qc = useQueryClient();
  const isAdmin = user.role === 'admin';
  const { data } = useQuery<{ settings: Record<string, Record<string, unknown>> }>({
    queryKey: ['settings'],
    queryFn: async () => {
      const res = await authFetch('/api/settings');
      if (!res.ok) throw new Error('Failed to load settings.');
      return res.json();
    },
  });

  const [companyName, setCompanyName] = useState('ClearDesk Retail');
  const [tone, setTone] = useState('calm, concise, empathetic, and factual');
  const [agentLimit, setAgentLimit] = useState('500');

  useEffect(() => {
    if (data?.settings?.['ai_behavior']) {
      setCompanyName(String(data.settings['ai_behavior']['companyName'] ?? 'ClearDesk Retail'));
      setTone(String(data.settings['ai_behavior']['tone'] ?? 'calm, concise, empathetic, and factual'));
    }
    if (data?.settings?.['approval_rules']) {
      setAgentLimit(String(data.settings['approval_rules']['agentRefundLimitDollars'] ?? '500'));
    }
  }, [data]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const r1 = await authFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          key: 'ai_behavior',
          value: { companyName, tone, model: 'gemini-helium', autoEscalateOnLowConfidence: true, ragTopK: 4 },
        }),
      });
      if (!r1.ok) throw new Error('Failed to save AI behavior.');
      const r2 = await authFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          key: 'approval_rules',
          value: {
            requireApprovalForCancellation: true,
            requireApprovalForRefund: true,
            requireApprovalForReturn: true,
            requireApprovalForAddressChange: true,
            requireApprovalForPaymentAdjustment: true,
            requireApprovalForCompensation: true,
            agentRefundLimitDollars: Number(agentLimit) || 500,
            adminRequiredAboveDollars: Number(agentLimit) || 500,
          },
        }),
      });
      if (!r2.ok) throw new Error('Failed to save approval rules.');
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings'] });
      qc.invalidateQueries({ queryKey: ['audit-logs'] });
      onToast('Settings saved and applied.', 'success');
    },
    onError: (err: Error) => onToast(err.message, 'error'),
  });

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Settings & Approval Rules
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Configure AI support persona and mandatory human-in-the-loop thresholds.
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
            Store / Organization Name
          </label>
          <input
            type="text"
            disabled={!isAdmin}
            value={companyName}
            onChange={(e) => setCompanyName(e.target.value)}
            className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 disabled:opacity-60"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
            AI Support Tone Instructions
          </label>
          <textarea
            rows={2}
            disabled={!isAdmin}
            value={tone}
            onChange={(e) => setTone(e.target.value)}
            className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 disabled:opacity-60"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
            Administrator Sign-Off Threshold (USD)
          </label>
          <input
            type="number"
            disabled={!isAdmin}
            value={agentLimit}
            onChange={(e) => setAgentLimit(e.target.value)}
            className="w-48 px-3.5 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 disabled:opacity-60"
          />
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            All cancellations, refunds, returns, address changes, payment adjustments, and goodwill credits require human review regardless of dollar amount.
          </p>
        </div>

        {isAdmin && (
          <div className="pt-2">
            <button
              type="button"
              onClick={() => saveMutation.mutate()}
              disabled={saveMutation.isPending}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
            >
              <Save className="w-4 h-4" />
              {saveMutation.isPending ? 'Saving...' : 'Save Configuration'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function AuditLogsView() {
  const [filter, setFilter] = useState('');
  const { data, isLoading } = useQuery<{ logs: AuditLogRecord[] }>({
    queryKey: ['audit-logs', filter],
    queryFn: async () => {
      const res = await authFetch(`/api/audit-logs?action=${encodeURIComponent(filter)}`);
      if (!res.ok) throw new Error('Failed to fetch audit logs.');
      return res.json();
    },
  });

  const logs = data?.logs ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Audit Logs
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Immutable security trail of every AI proposal, approval decision, duplicate block, and role check.
          </p>
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter by action..."
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
          />
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-5">Timestamp</th>
                <th className="py-3 px-4">Actor</th>
                <th className="py-3 px-4">Action</th>
                <th className="py-3 px-4">Resource</th>
                <th className="py-3 px-5 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {isLoading ? (
                <tr><td colSpan={5} className="py-10 text-center text-slate-500">Loading audit logs...</td></tr>
              ) : logs.length === 0 ? (
                <tr><td colSpan={5} className="py-10 text-center text-slate-500">No audit entries match.</td></tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-5 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatDateTime(log.createdAt)}
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100">{log.actorEmail}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">{log.actorRole}</div>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-800 dark:text-slate-200">{log.action}</td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-400">
                      {log.resourceType}:{log.resourceId}
                    </td>
                    <td className="py-3 px-5 text-right">
                      <span
                        className={`text-xs font-medium ${
                          log.status === 'success'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {humanizeLabel(log.status)}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function TicketsStubUnusedNote() {
  // Export TicketRecord type reference to keep clean module typing
  return null as unknown as TicketRecord | null;
}
