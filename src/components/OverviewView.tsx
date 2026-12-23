import React from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { ArrowRight } from 'lucide-react';
import {
  type AnalyticsResponse,
  type ApprovalRecord,
  formatCurrency,
  formatDateTime,
  humanizeLabel,
} from '../types/api.ts';

const PIE_COLORS = ['#2563EB', '#0F766E', '#64748B'];

export function OverviewView({
  analytics,
  approvals,
  isLoading,
  onNavigate,
  onInspectApproval,
}: {
  analytics?: AnalyticsResponse;
  approvals: ApprovalRecord[];
  isLoading: boolean;
  onNavigate: (tab: string) => void;
  onInspectApproval: (id: number) => void;
}) {
  const kpis = analytics?.kpis;
  const pendingList = approvals.filter((a) => a.status === 'pending' || a.status === 'info_requested').slice(0, 5);

  const metricCards = [
    { label: 'Total Customers', value: kpis?.totalCustomers ?? 0, sub: 'Active accounts' },
    { label: 'Conversations', value: kpis?.totalConversations ?? 0, sub: `${kpis?.aiAutomationRate ?? 0}% AI handled` },
    { label: 'Open Tickets', value: kpis?.openSupportTickets ?? 0, sub: 'Requiring follow-up' },
    { label: 'Pending Approvals', value: kpis?.pendingApprovals ?? 0, sub: 'Awaiting human review', accent: true },
    { label: 'Approved Requests', value: kpis?.approvedRequests ?? 0, sub: 'Executed atomically' },
    { label: 'Rejected Requests', value: kpis?.rejectedRequests ?? 0, sub: 'Declined after review' },
    { label: 'Avg Review Time', value: `${kpis?.avgResponseTimeMinutes ?? 0}m`, sub: 'Created to decision' },
    { label: 'Refunded Volume', value: formatCurrency(kpis?.totalRefundedCents ?? 0), sub: `of ${formatCurrency(kpis?.totalOrderVolumeCents ?? 0)} orders` },
  ];

  const barData = (analytics?.approvalsByType ?? []).map((row) => ({
    name: humanizeLabel(row.actionType).replace('Order ', ''),
    Pending: row.pending,
    Approved: row.approved,
    Rejected: row.rejected,
  }));

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Support Operations Overview
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Live queue status, AI resolution activity, and human-in-the-loop approval metrics.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('approvals')}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          Review Approvals
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      {/* KPI Grid — single flat hairline container with clean dividers */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900 overflow-hidden divide-y divide-slate-200 dark:divide-slate-800 lg:divide-y-0">
        {metricCards.map((item, idx) => (
          <div
            key={item.label}
            className={`p-5 ${idx % 4 !== 3 ? 'lg:border-r lg:border-slate-200 lg:dark:border-slate-800' : ''} ${idx >= 4 ? 'lg:border-t lg:border-slate-200 lg:dark:border-slate-800' : ''} ${idx % 2 === 0 ? 'border-r border-slate-200 dark:border-slate-800 lg:border-r' : ''}`}
          >
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{item.label}</div>
            {isLoading ? (
              <div className="mt-2 h-7 w-16 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
            ) : (
              <div
                className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${
                  item.accent && (kpis?.pendingApprovals ?? 0) > 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-900 dark:text-slate-100'
                }`}
              >
                {item.value}
              </div>
            )}
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{item.sub}</div>
          </div>
        ))}
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Approval Requests by Action Type
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">All recorded requests</span>
          </div>
          <div className="h-64">
            {barData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">
                No approval activity recorded yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={barData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b826" />
                  <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: 8,
                      color: '#f8fafc',
                      fontSize: 12,
                    }}
                  />
                  <Bar dataKey="Pending" fill="#d97706" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Approved" fill="#16a34a" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Rejected" fill="#dc2626" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-4">
            Conversation Message Mix
          </h2>
          <div className="h-48 flex-1">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={analytics?.channelBreakdown ?? []}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={48}
                  outerRadius={74}
                  paddingAngle={2}
                >
                  {(analytics?.channelBreakdown ?? []).map((entry, idx) => (
                    <Cell key={entry.name} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: 8,
                    color: '#f8fafc',
                    fontSize: 12,
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-3 space-y-1.5 border-t border-slate-200 dark:border-slate-800 pt-3">
            {(analytics?.channelBreakdown ?? []).map((row, idx) => (
              <div key={row.name} className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
                  <span
                    className="w-2.5 h-2.5 rounded-sm shrink-0"
                    style={{ backgroundColor: PIE_COLORS[idx % PIE_COLORS.length] }}
                  />
                  {row.name}
                </span>
                <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                  {row.value}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Pending Approvals Snapshot Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Pending Approval Queue
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              High-sensitivity customer actions awaiting administrator or agent sign-off.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('approvals')}
            className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
          >
            View all requests
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-5">Request</th>
                <th className="py-3 px-4">Customer</th>
                <th className="py-3 px-4">Order</th>
                <th className="py-3 px-4">Action</th>
                <th className="py-3 px-4">Risk</th>
                <th className="py-3 px-4 text-right">Amount</th>
                <th className="py-3 px-5 text-right">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {pendingList.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                    All pending approval requests have been reviewed.
                  </td>
                </tr>
              ) : (
                pendingList.map((row) => (
                  <tr
                    key={row.id}
                    onClick={() => onInspectApproval(row.id)}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-5 font-mono text-xs font-medium text-slate-900 dark:text-slate-100">
                      {row.requestCode}
                    </td>
                    <td className="py-3 px-4 text-slate-900 dark:text-slate-100">
                      {row.customer?.name ?? '—'}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-400">
                      {row.order?.orderNumber ?? '—'}
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                      {humanizeLabel(row.actionType)}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`text-xs font-medium ${
                          row.riskLevel === 'critical' || row.riskLevel === 'high'
                            ? 'text-red-600 dark:text-red-400'
                            : row.riskLevel === 'medium'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {humanizeLabel(row.riskLevel)}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {row.amountCents > 0 ? formatCurrency(row.amountCents) : '—'}
                    </td>
                    <td className="py-3 px-5 text-right text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                      {formatDateTime(row.createdAt)}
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
