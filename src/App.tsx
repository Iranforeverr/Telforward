import { useEffect, useState } from 'react';
import type {
  AccountProfile,
  AuthStage,
  ChannelMessagePreview,
  ForwardingJobState,
  PrivateChatDialog,
} from '../shared/types';
import { AccountConnectPanel } from './components/AccountConnectPanel';
import { ApiGuideModal } from './components/ApiGuideModal';
import { ChannelMessagePanel } from './components/ChannelMessagePanel';
import { ForwardingConsolePanel } from './components/ForwardingConsolePanel';
import { PrivateChatsPanel } from './components/PrivateChatsPanel';
import { subscribeForwardEvents, telegramApi } from './lib/api';
import { formatPersianNumber } from './lib/formatters';

type WorkspaceTab = 'connect' | 'channel' | 'chats' | 'console';

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('connect');
  const [apiGuideOpen, setApiGuideOpen] = useState(false);

  const [token, setToken] = useState<string | null>(null);
  const [authStage, setAuthStage] = useState<AuthStage>('disconnected');
  const [user, setUser] = useState<AccountProfile | null>(null);

  const [selectedPost, setSelectedPost] = useState<ChannelMessagePreview | null>(null);
  const [chats, setChats] = useState<PrivateChatDialog[]>([]);
  const [chatsLoaded, setChatsLoaded] = useState(false);
  const [selectedUserIds, setSelectedUserIds] = useState<Set<string>>(new Set());

  const [job, setJob] = useState<ForwardingJobState | null>(null);

  useEffect(() => {
    if (!token || authStage !== 'connected') return;
    const unsubscribe = subscribeForwardEvents(token, (nextJob) => {
      setJob(nextJob);
    });
    return unsubscribe;
  }, [token, authStage]);

  function handleResetSessionState() {
    setToken(null);
    setAuthStage('disconnected');
    setUser(null);
    setSelectedPost(null);
    setChats([]);
    setChatsLoaded(false);
    setSelectedUserIds(new Set());
    setJob(null);
    setActiveTab('connect');
  }

  async function handleTopDisconnect() {
    if (token) {
      await telegramApi.disconnect(token).catch(() => {});
    }
    handleResetSessionState();
  }

  async function handleStartForwarding(config: {
    delaySeconds: number;
    jitterSeconds: number;
    targetDurationHours: number | null;
    dropAuthor: boolean;
    silent: boolean;
  }) {
    if (!token || !selectedPost) return;
    const res = await telegramApi.startForwarding(token, {
      sourceKey: selectedPost.sourceKey,
      messageIds: selectedPost.albumMessageIds,
      targetUserIds: Array.from(selectedUserIds),
      delaySeconds: config.delaySeconds,
      jitterSeconds: config.jitterSeconds,
      targetDurationHours: config.targetDurationHours,
      dropAuthor: config.dropAuthor,
      silent: config.silent,
    });
    setJob(res.job);
    setActiveTab('console');
  }

  async function handleRetryFailed(failedUserIds: string[]) {
    if (!token || !selectedPost || !job) return;
    const res = await telegramApi.startForwarding(token, {
      sourceKey: selectedPost.sourceKey,
      messageIds: selectedPost.albumMessageIds,
      targetUserIds: failedUserIds,
      delaySeconds: job.delaySeconds,
      jitterSeconds: 2,
      targetDurationHours: null,
      dropAuthor: job.dropAuthor,
      silent: job.silent,
    });
    setJob(res.job);
  }

  const isConnected = authStage === 'connected' && Boolean(token);
  const isJobActive = Boolean(
    job &&
      (job.status === 'running' ||
        job.status === 'paused' ||
        job.status === 'flood_wait')
  );

  const navItems: { id: WorkspaceTab; label: string; enabled: boolean }[] = [
    { id: 'connect', label: 'اتصال اکانت', enabled: true },
    { id: 'channel', label: 'پیام کانال', enabled: isConnected },
    { id: 'chats', label: 'چت‌های شخصی', enabled: isConnected },
    { id: 'console', label: 'گزارش ارسال', enabled: isConnected },
  ];

  const steps: {
    id: WorkspaceTab;
    title: string;
    meta: string;
    enabled: boolean;
  }[] = [
    {
      id: 'connect',
      title: '01. اتصال اکانت تلگرام',
      meta: isConnected && user ? user.fullName : 'در انتظار ورود',
      enabled: true,
    },
    {
      id: 'channel',
      title: '02. انتخاب پیام کانال',
      meta: selectedPost
        ? `${selectedPost.channelTitle} · پیام #${selectedPost.messageId}`
        : 'پیامی انتخاب نشده',
      enabled: isConnected,
    },
    {
      id: 'chats',
      title: '03. چت‌های شخصی و تنظیمات',
      meta: chatsLoaded
        ? `${formatPersianNumber(selectedUserIds.size)} از ${formatPersianNumber(chats.length)} چت انتخاب‌شده`
        : 'لیست دریافت نشده',
      enabled: isConnected,
    },
    {
      id: 'console',
      title: '04. مانیتورینگ و گزارش ارسال',
      meta: job
        ? `${formatPersianNumber(job.sent)} ارسال‌شده · ${formatPersianNumber(job.failed)} ناموفق`
        : 'آماده اجرا',
      enabled: isConnected,
    },
  ];

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1320px] items-center justify-between gap-8 px-6 py-4">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('connect');
            }}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            پخش پیام تلگرام
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={!item.enabled}
                onClick={() => setActiveTab(item.id)}
                className={`whitespace-nowrap shrink-0 transition-colors ${
                  activeTab === item.id
                    ? 'text-[#0284C7] underline underline-offset-8'
                    : item.enabled
                      ? 'text-slate-600 hover:text-slate-900'
                      : 'cursor-not-allowed text-slate-300'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="shrink-0">
            {isConnected ? (
              <button
                type="button"
                onClick={handleTopDisconnect}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-rose-700 whitespace-nowrap shrink-0"
              >
                قطع اتصال
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setApiGuideOpen(true)}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                راهنمای دریافت API
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1320px] px-4 py-6 sm:px-6 md:py-8">
        {/* Compact mobile step switcher */}
        <div className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:hidden">
          {navItems.map((item, idx) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                disabled={!item.enabled}
                onClick={() => setActiveTab(item.id)}
                className={`rounded-lg border px-3 py-2.5 text-center text-xs font-semibold transition-colors whitespace-nowrap ${
                  isActive
                    ? 'border-[#0284C7] bg-[#0284C7] text-white'
                    : item.enabled
                      ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      : 'cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400'
                }`}
              >
                {idx + 1}. {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col gap-8 lg:flex-row lg:items-start">
          <aside className="hidden w-full shrink-0 lg:block lg:w-[280px]">
            <div className="rounded-xl border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-5 py-4">
                <h1 className="text-sm font-bold text-slate-900">مراحل فوروارد گروهی</h1>
                <p className="mt-1 text-xs leading-5 text-slate-500">
                  ارسال مستقیم پیام کانال به تمام گفت‌وگوهای خصوصی اکانت
                </p>
              </div>

              <div className="divide-y divide-slate-100">
                {steps.map((step) => {
                  const isActive = activeTab === step.id;
                  return (
                    <button
                      key={step.id}
                      type="button"
                      disabled={!step.enabled}
                      onClick={() => setActiveTab(step.id)}
                      className={`block w-full px-5 py-4 text-right transition-colors ${
                        isActive
                          ? 'bg-[#0284C7]/[0.05]'
                          : step.enabled
                            ? 'bg-white hover:bg-slate-50'
                            : 'cursor-not-allowed bg-white opacity-45'
                      }`}
                    >
                      <span
                        className={`block text-sm font-semibold ${
                          isActive ? 'text-[#0284C7]' : 'text-slate-900'
                        }`}
                      >
                        {step.title}
                      </span>
                      <span className="mt-1 block truncate text-xs text-slate-500">
                        {step.meta}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </aside>

          <div className="min-w-0 flex-1">
            {activeTab === 'connect' && (
              <AccountConnectPanel
                token={token}
                authStage={authStage}
                user={user}
                onSessionToken={setToken}
                onAuthStage={setAuthStage}
                onUserLoaded={setUser}
                onOpenApiGuide={() => setApiGuideOpen(true)}
                onProceedNext={() => setActiveTab('channel')}
              />
            )}

            {activeTab === 'channel' && isConnected && token && (
              <ChannelMessagePanel
                token={token}
                selectedPost={selectedPost}
                onSelectPost={setSelectedPost}
                onProceedNext={() => setActiveTab('chats')}
              />
            )}

            {activeTab === 'chats' && isConnected && token && (
              <PrivateChatsPanel
                token={token}
                chats={chats}
                chatsLoaded={chatsLoaded}
                onChatsLoaded={(list) => {
                  setChats(list);
                  setChatsLoaded(true);
                }}
                selectedUserIds={selectedUserIds}
                onChangeSelectedUserIds={setSelectedUserIds}
                selectedPost={selectedPost}
                onStartForwarding={handleStartForwarding}
                isJobActive={isJobActive}
              />
            )}

            {activeTab === 'console' && isConnected && token && (
              <ForwardingConsolePanel
                job={job}
                onPause={async () => {
                  const res = await telegramApi.pauseForwarding(token);
                  setJob(res.job);
                }}
                onResume={async () => {
                  const res = await telegramApi.resumeForwarding(token);
                  setJob(res.job);
                }}
                onStop={async () => {
                  const res = await telegramApi.stopForwarding(token);
                  setJob(res.job);
                }}
                onRetryFailed={handleRetryFailed}
                onGoToChats={() => setActiveTab('chats')}
              />
            )}
          </div>
        </div>
      </main>

      <ApiGuideModal open={apiGuideOpen} onClose={() => setApiGuideOpen(false)} />
    </div>
  );
}
