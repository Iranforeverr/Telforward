import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AccountProfile,
  AuthStage,
  ChannelMessagePreview,
  ForwardingJobState,
  ForwardingJobSummary,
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

function isStatusActive(status: ForwardingJobState['status']): boolean {
  return status === 'running' || status === 'paused' || status === 'flood_wait';
}

function jobToSummary(job: ForwardingJobState): ForwardingJobSummary {
  const alreadySent = job.alreadySent || 0;
  const remaining = Math.max(0, job.total - (job.sent + alreadySent));
  return {
    id: job.id,
    accountId: job.accountId,
    sourceChannelId: job.sourceChannelId,
    sourceChannelTitle: job.sourceChannelTitle,
    sourceChannelUsername: job.sourceChannelUsername,
    messageIds: job.messageIds,
    postTextSnippet: job.postTextSnippet,
    status: job.status,
    total: job.total,
    sent: job.sent,
    alreadySent,
    failed: job.failed,
    skipped: job.skipped,
    remaining,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    delaySeconds: job.delaySeconds,
    targetDurationHours: job.targetDurationHours,
    dropAuthor: job.dropAuthor,
    silent: job.silent,
  };
}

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
  const [activeJob, setActiveJob] = useState<ForwardingJobState | null>(null);
  const [jobHistory, setJobHistory] = useState<ForwardingJobSummary[]>([]);
  const selectedJobIdRef = useRef<string | null>(null);

  useEffect(() => {
    selectedJobIdRef.current = job?.id ?? null;
  }, [job?.id]);

  const loadAccountJobs = useCallback(async (sessionToken: string, selectLatestIfEmpty = true) => {
    try {
      const res = await telegramApi.getForwardJobs(sessionToken);
      setJobHistory(res.jobs);
      setActiveJob(res.activeJob);

      if (res.activeJob) {
        if (!selectedJobIdRef.current || selectedJobIdRef.current === res.activeJob.id) {
          setJob(res.activeJob);
        }
      } else if (selectLatestIfEmpty && !selectedJobIdRef.current && res.jobs.length > 0) {
        const latest = await telegramApi.getForwardJobById(sessionToken, res.jobs[0].id);
        setJob(latest.job);
      }
    } catch {
      // ignore transient fetch errors on connect
    }
  }, []);

  useEffect(() => {
    if (!token || authStage !== 'connected') return;

    loadAccountJobs(token, true);

    const unsubscribe = subscribeForwardEvents(token, (nextJob) => {
      const live = isStatusActive(nextJob.status);
      setActiveJob(live ? nextJob : null);

      setJob((prev) => {
        if (!prev || prev.id === nextJob.id) {
          return nextJob;
        }
        return prev;
      });

      const summary = jobToSummary(nextJob);
      setJobHistory((prev) => {
        const idx = prev.findIndex((item) => item.id === summary.id);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = summary;
          return copy;
        }
        return [summary, ...prev];
      });
    });

    return unsubscribe;
  }, [token, authStage, loadAccountJobs]);

  function handleResetSessionState() {
    setToken(null);
    setAuthStage('disconnected');
    setUser(null);
    setSelectedPost(null);
    setChats([]);
    setChatsLoaded(false);
    setSelectedUserIds(new Set());
    setJob(null);
    setActiveJob(null);
    setJobHistory([]);
    selectedJobIdRef.current = null;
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
    skipAlreadyDelivered: boolean;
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
      skipAlreadyDelivered: config.skipAlreadyDelivered,
      postTextSnippet: selectedPost.text.slice(0, 140),
      postDate: selectedPost.date,
    });
    setJob(res.job);
    setActiveJob(res.job);
    setJobHistory((prev) => [jobToSummary(res.job), ...prev.filter((j) => j.id !== res.job.id)]);
    setActiveTab('console');
  }

  async function handleSelectJob(jobId: string) {
    if (!token) return;
    const res = await telegramApi.getForwardJobById(token, jobId);
    setJob(res.job);
  }

  async function handleResumeRemaining(jobId: string, targetDurationHours: number | null) {
    if (!token) return;
    const res = await telegramApi.resumeRemainingJob(token, jobId, {
      targetDurationHours,
      skipAlreadyDelivered: true,
    });
    setJob(res.job);
    setActiveJob(res.job);
    setJobHistory((prev) => [jobToSummary(res.job), ...prev.filter((j) => j.id !== res.job.id)]);
    setActiveTab('console');
  }

  const isConnected = authStage === 'connected' && Boolean(token);
  const activeJobId = activeJob && isStatusActive(activeJob.status) ? activeJob.id : null;
  const isJobActive = Boolean(activeJobId);

  const navItems: { id: WorkspaceTab; label: string; enabled: boolean }[] = [
    { id: 'connect', label: 'اتصال اکانت', enabled: true },
    { id: 'channel', label: 'پیام کانال', enabled: isConnected },
    { id: 'chats', label: 'چت‌های شخصی', enabled: isConnected },
    { id: 'console', label: 'گزارش ارسال', enabled: isConnected },
  ];

  const displayJobForSidebar = activeJob || job;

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
      meta: displayJobForSidebar
        ? `${formatPersianNumber(displayJobForSidebar.sent)} ارسال‌شده · ${formatPersianNumber(displayJobForSidebar.alreadySent || 0)} تکراری`
        : jobHistory.length > 0
          ? `${formatPersianNumber(jobHistory.length)} درخواست قبلی`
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
                activeJob={activeJob}
                jobHistoryCount={jobHistory.length}
                onSessionToken={setToken}
                onAuthStage={setAuthStage}
                onUserLoaded={setUser}
                onOpenApiGuide={() => setApiGuideOpen(true)}
                onProceedNext={() => setActiveTab('channel')}
                onGoToConsole={() => setActiveTab('console')}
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
                jobHistory={jobHistory}
                activeJobId={activeJobId}
                onPause={async () => {
                  const res = await telegramApi.pauseForwarding(token);
                  setJob(res.job);
                  setActiveJob(res.job);
                }}
                onResume={async () => {
                  const res = await telegramApi.resumeForwarding(token);
                  setJob(res.job);
                  setActiveJob(res.job);
                }}
                onStop={async () => {
                  const res = await telegramApi.stopForwarding(token);
                  setJob(res.job);
                  setActiveJob(null);
                  await loadAccountJobs(token, false);
                }}
                onSelectJob={handleSelectJob}
                onResumeRemaining={handleResumeRemaining}
                onRefreshHistory={() => loadAccountJobs(token, false)}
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
