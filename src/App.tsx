import React, { useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  LayoutDashboard,
  MessageSquare,
  ShieldCheck,
  Users,
  Package,
  BookOpen,
  BarChart3,
  UserCog,
  Settings,
  ScrollText,
  Bell,
  Sun,
  Moon,
  LogOut,
  Headphones,
  Menu,
  X,
} from 'lucide-react';
import { auth, authFetch, logOut, signInWithGoogle } from './lib/firebase.ts';
import type {
  AnalyticsResponse,
  ApprovalRecord,
  AuthUser,
  NotificationRecord,
} from './types/api.ts';
import { OverviewView } from './components/OverviewView.tsx';
import { ApprovalsView } from './components/ApprovalsView.tsx';
import { ConversationsView } from './components/ConversationsView.tsx';
import { CustomerChatPortal } from './components/CustomerChatPortal.tsx';
import { KnowledgeBaseView } from './components/KnowledgeBaseView.tsx';
import { AnalyticsView } from './components/AnalyticsView.tsx';
import {
  AgentsView,
  AuditLogsView,
  CustomersView,
  OrdersView,
  SettingsView,
} from './components/DataViews.tsx';
import { ToastStack, UserAvatar, type ToastItem } from './components/ui/ConfirmDialog.tsx';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

type NavTab =
  | 'overview'
  | 'conversations'
  | 'approvals'
  | 'chat'
  | 'customers'
  | 'orders'
  | 'knowledge'
  | 'analytics'
  | 'agents'
  | 'settings'
  | 'audit';

function ClearDeskShell() {
  const qc = useQueryClient();
  const [fbUser, setFbUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  const [dark, setDark] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('cleardesk-theme') === 'dark';
  });

  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [inspectApprovalId, setInspectApprovalId] = useState<number | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    const root = document.documentElement;
    if (dark) {
      root.classList.add('dark');
      localStorage.setItem('cleardesk-theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('cleardesk-theme', 'light');
    }
  }, [dark]);

  useEffect(() => {
    return onAuthStateChanged(auth, (u) => {
      setFbUser(u);
      setAuthReady(true);
      if (!u) {
        qc.clear();
      }
    });
  }, [qc]);

  const addToast = (message: string, tone: 'success' | 'error' | 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev, { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  };

  const { data: meData, isLoading: meLoading, error: meError } = useQuery<{ user: AuthUser }>({
    queryKey: ['auth-me', fbUser?.uid],
    enabled: Boolean(fbUser),
    queryFn: async () => {
      const res = await authFetch('/api/auth/me');
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || 'Could not load your account profile.');
      }
      return res.json();
    },
  });

  const user = meData?.user;
  const isStaff = user && (user.role === 'admin' || user.role === 'agent');

  useEffect(() => {
    if (user && user.role === 'customer') {
      setActiveTab('chat');
    }
  }, [user]);

  const { data: analyticsData, isLoading: analyticsLoading } = useQuery<AnalyticsResponse>({
    queryKey: ['analytics'],
    enabled: Boolean(isStaff),
    queryFn: async () => {
      const res = await authFetch('/api/analytics');
      if (!res.ok) throw new Error('Failed to load analytics.');
      return res.json();
    },
  });

  const { data: approvalsData } = useQuery<{ approvals: ApprovalRecord[] }>({
    queryKey: ['approvals', 'all'],
    enabled: Boolean(isStaff),
    queryFn: async () => {
      const res = await authFetch('/api/approvals?status=all');
      if (!res.ok) throw new Error('Failed to load approvals.');
      return res.json();
    },
  });

  const { data: notifData } = useQuery<{ notifications: NotificationRecord[] }>({
    queryKey: ['notifications'],
    enabled: Boolean(user),
    refetchInterval: 25_000,
    queryFn: async () => {
      const res = await authFetch('/api/notifications');
      if (!res.ok) return { notifications: [] };
      return res.json();
    },
  });

  const unreadCount = (notifData?.notifications ?? []).filter((n) => !n.isRead).length;
  const pendingApprovalsCount = analyticsData?.kpis?.pendingApprovals ?? 0;

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSigningIn(false);
    }
  };

  const markAllRead = async () => {
    try {
      await authFetch('/api/notifications/read-all', { method: 'POST' });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    } catch {
      // ignore
    }
  };

  const jumpToApproval = (id: number) => {
    setInspectApprovalId(id);
    setActiveTab('approvals');
    setMobileNavOpen(false);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-sm text-slate-500">
        Loading ClearDesk...
      </div>
    );
  }

  // Sign-in Screen
  if (!fbUser) {
    return (
      <div className="min-h-screen grid grid-cols-1 lg:grid-cols-2 bg-slate-50 dark:bg-slate-950">
        <div className="hidden lg:flex flex-col justify-between p-12 bg-slate-900 text-slate-100 border-r border-slate-800">
          <div className="flex items-center gap-2.5 text-lg font-semibold font-[var(--font-display)] tracking-tight">
            <ShieldCheck className="w-5 h-5 text-blue-400" />
            ClearDesk
          </div>
          <div className="max-w-md space-y-5">
            <h1 className="text-4xl font-semibold tracking-tight leading-tight">
              AI support automation with enforced human sign-off.
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Automate order tracking, shipping updates, and policy answers from verified documents while holding refunds, cancellations, returns, and address changes inside an auditable approval queue.
            </p>
            <div className="pt-4 border-t border-slate-800 grid grid-cols-2 gap-6 text-xs">
              <div>
                <div className="text-slate-400">Backend Enforcement</div>
                <div className="mt-1 font-medium text-white">Atomic row-locked execution</div>
              </div>
              <div>
                <div className="text-slate-400">Knowledge Retrieval</div>
                <div className="mt-1 font-medium text-white">Policy-grounded RAG citations</div>
              </div>
            </div>
          </div>
          <div className="text-xs text-slate-500">ClearDesk Operations Console</div>
        </div>

        <div className="flex items-center justify-center p-8">
          <div className="w-full max-w-sm space-y-6">
            <div>
              <div className="lg:hidden flex items-center gap-2 text-lg font-semibold text-slate-900 dark:text-slate-100 mb-6">
                <ShieldCheck className="w-5 h-5 text-blue-600" />
                ClearDesk
              </div>
              <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                Sign in to ClearDesk
              </h2>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                Use your Google account to access the support dashboard or customer chat portal.
              </p>
            </div>

            {authError && (
              <div className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
                {authError}
              </div>
            )}

            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={signingIn}
              className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-100 text-sm font-medium transition-colors disabled:opacity-60"
            >
              {signingIn ? 'Opening sign-in...' : 'Continue with Google'}
            </button>

            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-200 dark:border-slate-800">
              <span>Role-based access enforced server-side</span>
              <button
                type="button"
                onClick={() => setDark((d) => !d)}
                className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100"
              >
                {dark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                {dark ? 'Light' : 'Dark'}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (meLoading || !user) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 gap-3 p-6 text-center">
        {meError ? (
          <>
            <p className="text-sm text-red-600 dark:text-red-400">{(meError as Error).message}</p>
            <button
              type="button"
              onClick={() => logOut()}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-sm"
            >
              Sign out
            </button>
          </>
        ) : (
          <p className="text-sm text-slate-500">Preparing your workspace...</p>
        )}
      </div>
    );
  }

  const navItems: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }>; staffOnly?: boolean; count?: number }> =
    user.role === 'customer'
      ? [{ id: 'chat', label: 'Support Chat', icon: Headphones }]
      : [
          { id: 'overview', label: 'Overview', icon: LayoutDashboard, staffOnly: true },
          { id: 'approvals', label: 'Approval Queue', icon: ShieldCheck, staffOnly: true, count: pendingApprovalsCount },
          { id: 'conversations', label: 'Live Conversations', icon: MessageSquare, staffOnly: true },
          { id: 'chat', label: 'Customer Chat', icon: Headphones },
          { id: 'customers', label: 'Customers', icon: Users, staffOnly: true },
          { id: 'orders', label: 'Orders', icon: Package, staffOnly: true },
          { id: 'knowledge', label: 'AI Knowledge Base', icon: BookOpen, staffOnly: true },
          { id: 'analytics', label: 'Support Analytics', icon: BarChart3, staffOnly: true },
          { id: 'agents', label: 'Agent Management', icon: UserCog, staffOnly: true },
          { id: 'settings', label: 'Settings', icon: Settings, staffOnly: true },
          { id: 'audit', label: 'Audit Logs', icon: ScrollText, staffOnly: true },
        ];

  const activeLabel = navItems.find((n) => n.id === activeTab)?.label ?? 'Overview';

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Mobile overlay */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/40 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-64 shrink-0 flex flex-col bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 transition-transform lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2 font-semibold text-base tracking-tight whitespace-nowrap">
            <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            ClearDesk
          </div>
          <button
            type="button"
            className="lg:hidden p-1 text-slate-500"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span className="font-mono tabular-nums text-xs font-semibold text-amber-600 dark:text-amber-400">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <UserAvatar src={user.avatarUrl} name={user.fullName} size={32} />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {user.fullName}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate capitalize">
                {user.role} · {user.email}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => logOut()}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 h-14 px-4 sm:px-8 flex items-center justify-between gap-4 bg-white/90 dark:bg-slate-900/90 backdrop-blur border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-slate-500 dark:text-slate-400 truncate">
              ClearDesk <span className="mx-1.5 text-slate-300 dark:text-slate-700">/</span>
              <span className="font-medium text-slate-900 dark:text-slate-100">{activeLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 relative">
            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label="Toggle color theme"
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setShowNotifications((v) => !v)}
              className="relative p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute top-1 right-1 text-[10px] font-mono font-bold text-amber-600 dark:text-amber-400 leading-none">
                  {unreadCount}
                </span>
              )}
            </button>

            {showNotifications && (
              <div className="absolute right-0 top-12 w-80 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl overflow-hidden z-50">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <span className="text-xs font-semibold">Notifications</span>
                  <button
                    type="button"
                    onClick={markAllRead}
                    className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    Mark all read
                  </button>
                </div>
                <div className="max-h-80 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
                  {(notifData?.notifications ?? []).length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">You’re all caught up.</div>
                  ) : (
                    (notifData?.notifications ?? []).map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => {
                          setShowNotifications(false);
                          if (n.entityType === 'approval_request' && n.entityId) {
                            jumpToApproval(n.entityId);
                          }
                        }}
                        className={`w-full text-left px-4 py-3 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors ${
                          n.isRead ? 'opacity-70' : ''
                        }`}
                      >
                        <div className="font-medium text-slate-900 dark:text-slate-100">{n.title}</div>
                        <div className="mt-0.5 text-slate-500 dark:text-slate-400">{n.body}</div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 p-5 sm:p-8 max-w-[1400px] w-full mx-auto">
          {activeTab === 'overview' && isStaff && (
            <OverviewView
              analytics={analyticsData}
              approvals={approvalsData?.approvals ?? []}
              isLoading={analyticsLoading}
              onNavigate={(t) => setActiveTab(t as NavTab)}
              onInspectApproval={jumpToApproval}
            />
          )}
          {activeTab === 'approvals' && isStaff && (
            <ApprovalsView initialSelectedId={inspectApprovalId} onToast={addToast} />
          )}
          {activeTab === 'conversations' && isStaff && (
            <ConversationsView onInspectApproval={jumpToApproval} onToast={addToast} />
          )}
          {activeTab === 'chat' && (
            <CustomerChatPortal
              user={user}
              onToast={addToast}
              onInspectApproval={isStaff ? jumpToApproval : undefined}
            />
          )}
          {activeTab === 'customers' && isStaff && <CustomersView />}
          {activeTab === 'orders' && isStaff && <OrdersView />}
          {activeTab === 'knowledge' && isStaff && <KnowledgeBaseView user={user} onToast={addToast} />}
          {activeTab === 'analytics' && isStaff && <AnalyticsView analytics={analyticsData} />}
          {activeTab === 'agents' && isStaff && <AgentsView user={user} onToast={addToast} />}
          {activeTab === 'settings' && isStaff && <SettingsView user={user} onToast={addToast} />}
          {activeTab === 'audit' && isStaff && <AuditLogsView />}
        </main>
      </div>

      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ClearDeskShell />
    </QueryClientProvider>
  );
}
