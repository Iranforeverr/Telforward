import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCheck,
  CheckSquare,
  Clock,
  Loader2,
  RefreshCw,
  ScanSearch,
  Search,
  Send,
  Square,
  Users,
} from 'lucide-react';
import type {
  ChannelMessagePreview,
  DeliveryScanState,
  PrivateChatDialog,
} from '../../shared/types';
import { subscribeDeliveryScanEvents, telegramApi } from '../lib/api';
import {
  formatPersianDate,
  formatPersianDecimal,
  formatPersianDuration,
  formatPersianNumber,
} from '../lib/formatters';

interface PrivateChatsPanelProps {
  token: string;
  chats: PrivateChatDialog[];
  chatsLoaded: boolean;
  onChatsLoaded: (chats: PrivateChatDialog[]) => void;
  selectedUserIds: Set<string>;
  onChangeSelectedUserIds: (ids: Set<string>) => void;
  selectedPost: ChannelMessagePreview | null;
  onStartForwarding: (config: {
    delaySeconds: number;
    jitterSeconds: number;
    targetDurationHours: number | null;
    dropAuthor: boolean;
    silent: boolean;
    skipAlreadyDelivered: boolean;
  }) => Promise<void>;
  isJobActive: boolean;
}

type FilterSegment =
  | 'humans'
  | 'contacts'
  | 'archived'
  | 'all_with_bots'
  | 'not_sent'
  | 'already_sent';
type PacingMode = 'duration' | 'manual';

const DURATION_PRESETS = [3, 6, 12, 18, 24, 48] as const;

export function PrivateChatsPanel({
  token,
  chats,
  chatsLoaded,
  onChatsLoaded,
  selectedUserIds,
  onChangeSelectedUserIds,
  selectedPost,
  onStartForwarding,
  isJobActive,
}: PrivateChatsPanelProps) {
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [scannedDialogs, setScannedDialogs] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [filterSegment, setFilterSegment] = useState<FilterSegment>('humans');
  const [excludeDeleted, setExcludeDeleted] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  const [pacingMode, setPacingMode] = useState<PacingMode>('duration');
  const [durationHours, setDurationHours] = useState<number>(12);
  const [delaySeconds, setDelaySeconds] = useState(10);
  const [dropAuthor, setDropAuthor] = useState(false);
  const [silent, setSilent] = useState(false);
  const [skipAlreadyDelivered, setSkipAlreadyDelivered] = useState(true);

  const [scan, setScan] = useState<DeliveryScanState | null>(null);
  const [scanBusy, setScanBusy] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [ignorePostDateShortcut, setIgnorePostDateShortcut] = useState(false);

  const headerCheckboxRef = useRef<HTMLInputElement | null>(null);
  const stopScanRef = useRef(false);
  const userTouchedSelectionRef = useRef(false);

  async function runProgressiveFetch(reset: boolean) {
    stopScanRef.current = false;
    setError(null);
    if (reset || chats.length === 0) {
      setLoading(true);
    } else {
      setLoadingMore(true);
    }

    let firstBatch = true;
    let shouldReset = reset;

    try {
      while (!stopScanRef.current) {
        const batch = await telegramApi.getPrivateChats(token, shouldReset);
        shouldReset = false;

        setScannedDialogs(batch.scannedDialogs);
        setHasMore(batch.hasMore);
        onChatsLoaded(batch.chats);

        if (firstBatch) {
          setLoading(false);
          firstBatch = false;
        }

        // Keep selection synced automatically during initial load unless user manually changed checkboxes
        if (!userTouchedSelectionRef.current) {
          const humansNonDeleted = batch.chats.filter((c) => !c.isBot && !c.isDeleted);
          if (humansNonDeleted.length > 0) {
            onChangeSelectedUserIds(new Set(humansNonDeleted.map((c) => c.id)));
          } else if (batch.chats.length > 0 && !batch.hasMore) {
            // Account has only bots or deleted chats: switch filter so user actually sees them!
            setFilterSegment('all_with_bots');
            setExcludeDeleted(false);
            onChangeSelectedUserIds(new Set(batch.chats.map((c) => c.id)));
          }
        }

        if (!batch.hasMore) {
          break;
        }

        setLoadingMore(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در دریافت چت‌های شخصی');
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    if (!chatsLoaded) {
      runProgressiveFetch(false);
    }
    return () => {
      stopScanRef.current = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    telegramApi
      .getDeliveryScanStatus(token)
      .then((res) => {
        if (res.scan) setScan(res.scan);
      })
      .catch(() => {});

    const unsubscribe = subscribeDeliveryScanEvents(token, (nextScan) => {
      setScan(nextScan);
    });
    return unsubscribe;
  }, [token]);

  const activeScanForPost = useMemo(() => {
    if (!scan || !selectedPost) return null;
    if (
      scan.sourceChannelId === selectedPost.channelId &&
      scan.messageIds.includes(selectedPost.messageId)
    ) {
      return scan;
    }
    return null;
  }, [scan, selectedPost]);

  const notSentSet = useMemo(
    () => new Set(activeScanForPost?.notSentIds || []),
    [activeScanForPost]
  );
  const alreadySentSet = useMemo(
    () => new Set(activeScanForPost?.alreadySentIds || []),
    [activeScanForPost]
  );
  const scanErrorSet = useMemo(
    () => new Set(activeScanForPost?.errorIds || []),
    [activeScanForPost]
  );

  const isScanning = Boolean(
    activeScanForPost &&
      (activeScanForPost.status === 'running' || activeScanForPost.status === 'flood_wait')
  );

  const counts = useMemo(() => {
    const base = excludeDeleted ? chats.filter((c) => !c.isDeleted) : chats;
    return {
      humans: base.filter((c) => !c.isBot).length,
      contacts: base.filter((c) => c.isContact && !c.isBot).length,
      archived: base.filter((c) => c.isArchived).length,
      all_with_bots: base.length,
      not_sent: activeScanForPost ? activeScanForPost.notSentIds.length : 0,
      already_sent: activeScanForPost ? activeScanForPost.alreadySentIds.length : 0,
    };
  }, [chats, excludeDeleted, activeScanForPost]);

  const filteredChats = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return chats.filter((chat) => {
      if (filterSegment === 'not_sent') {
        if (!notSentSet.has(chat.id)) return false;
      } else if (filterSegment === 'already_sent') {
        if (!alreadySentSet.has(chat.id)) return false;
      } else {
        if (excludeDeleted && chat.isDeleted) return false;
        if (filterSegment === 'humans' && chat.isBot) return false;
        if (filterSegment === 'contacts' && (!chat.isContact || chat.isBot)) return false;
        if (filterSegment === 'archived' && !chat.isArchived) return false;
      }

      if (q) {
        const hay = [
          chat.fullName,
          chat.username || '',
          chat.phone || '',
          chat.id,
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [chats, excludeDeleted, filterSegment, searchQuery, notSentSet, alreadySentSet]);

  const filteredSelectedCount = useMemo(() => {
    return filteredChats.filter((c) => selectedUserIds.has(c.id)).length;
  }, [filteredChats, selectedUserIds]);

  const allFilteredSelected =
    filteredChats.length > 0 && filteredSelectedCount === filteredChats.length;
  const someFilteredSelected =
    filteredSelectedCount > 0 && filteredSelectedCount < filteredChats.length;

  useEffect(() => {
    if (headerCheckboxRef.current) {
      headerCheckboxRef.current.indeterminate = someFilteredSelected;
    }
  }, [someFilteredSelected]);

  function handleSelectAllFiltered() {
    userTouchedSelectionRef.current = true;
    const next = new Set(selectedUserIds);
    for (const c of filteredChats) {
      next.add(c.id);
    }
    onChangeSelectedUserIds(next);
  }

  function handleClearAll() {
    userTouchedSelectionRef.current = true;
    onChangeSelectedUserIds(new Set());
  }

  function handleToggleHeaderCheckbox() {
    userTouchedSelectionRef.current = true;
    if (allFilteredSelected) {
      const next = new Set(selectedUserIds);
      for (const c of filteredChats) {
        next.delete(c.id);
      }
      onChangeSelectedUserIds(next);
    } else {
      handleSelectAllFiltered();
    }
  }

  function toggleUser(userId: string) {
    userTouchedSelectionRef.current = true;
    const next = new Set(selectedUserIds);
    if (next.has(userId)) {
      next.delete(userId);
    } else {
      next.add(userId);
    }
    onChangeSelectedUserIds(next);
  }

  const computedDelaySeconds = useMemo(() => {
    if (pacingMode === 'manual') return delaySeconds;
    const count = Math.max(2, selectedUserIds.size);
    const raw = (Math.max(1, durationHours) * 3600) / (count - 1);
    return Math.min(3600, Math.max(2, Number(raw.toFixed(1))));
  }, [pacingMode, delaySeconds, durationHours, selectedUserIds.size]);

  const estimatedTotalSeconds = useMemo(() => {
    if (selectedUserIds.size <= 1) return 0;
    const intervals = selectedUserIds.size - 1;
    if (pacingMode === 'duration') {
      return Math.round(intervals * computedDelaySeconds);
    }
    return Math.round(intervals * (delaySeconds + 1));
  }, [pacingMode, computedDelaySeconds, delaySeconds, selectedUserIds.size]);

  const chatsPerHour = useMemo(() => {
    if (computedDelaySeconds <= 0) return 0;
    return Math.max(1, Math.round(3600 / computedDelaySeconds));
  }, [computedDelaySeconds]);

  async function handleStartScan() {
    if (!selectedPost) {
      setScanError('ابتدا در مرحله دوم یک پیام از کانال انتخاب کنید.');
      return;
    }
    const targetIds =
      selectedUserIds.size > 0
        ? Array.from(selectedUserIds)
        : filteredChats.map((c) => c.id);
    if (targetIds.length === 0) {
      setScanError('چتی برای بررسی انتخاب نشده است.');
      return;
    }
    setScanError(null);
    setScanBusy(true);
    try {
      const res = await telegramApi.startDeliveryScan(token, {
        sourceKey: selectedPost.sourceKey,
        messageIds: selectedPost.albumMessageIds,
        targetUserIds: targetIds,
        postDate: selectedPost.date,
        postTextSnippet: selectedPost.text.slice(0, 140),
        ignorePostDateShortcut,
      });
      setScan(res.scan);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'خطا در شروع بررسی');
    } finally {
      setScanBusy(false);
    }
  }

  async function handleStopScan() {
    setScanBusy(true);
    try {
      const res = await telegramApi.stopDeliveryScan(token);
      setScan(res.scan);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'خطا در توقف بررسی');
    } finally {
      setScanBusy(false);
    }
  }

  function handleSelectOnlyNotSent() {
    if (!activeScanForPost) return;
    userTouchedSelectionRef.current = true;
    onChangeSelectedUserIds(new Set(activeScanForPost.notSentIds));
    setFilterSegment('not_sent');
  }

  async function handleStartClick() {
    if (!selectedPost) {
      setError('ابتدا در مرحله دوم یک پیام از کانال انتخاب کنید.');
      return;
    }
    if (selectedUserIds.size === 0) {
      setError('حداقل یک چت شخصی را انتخاب کنید.');
      return;
    }
    setError(null);
    setStarting(true);
    try {
      await onStartForwarding({
        delaySeconds: pacingMode === 'duration' ? computedDelaySeconds : delaySeconds,
        jitterSeconds: 2,
        targetDurationHours: pacingMode === 'duration' ? durationHours : null,
        dropAuthor,
        silent,
        skipAlreadyDelivered,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در شروع فوروارد');
    } finally {
      setStarting(false);
    }
  }

  return (
    <div className="space-y-6">
      {selectedPost && chats.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 md:p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
                <ScanSearch className="h-5 w-5 text-[#0284C7] shrink-0" />
                <span>بررسی دقیق قبل از ارسال: برای چند نفر نفرستاده‌ایم؟</span>
              </h3>
              <p className="mt-1 text-xs leading-6 text-slate-600">
                بدون ارسال هیچ پیامی، تا ۱۵۰ پیام آخر هر چت (از جمله پیام‌های فورواردی، عکس/ویدیو و متن) بررسی می‌شود تا دقیقاً مشخص شود از بین{' '}
                <strong className="tabular-nums text-slate-900">
                  {formatPersianNumber(
                    selectedUserIds.size > 0 ? selectedUserIds.size : filteredChats.length
                  )}
                </strong>{' '}
                چت انتخابی چند نفر پیام #{selectedPost.messageId} از «{selectedPost.channelTitle}» را قبلاً دریافت کرده‌اند و چند نفر هنوز نگرفته‌اند.
              </p>
              <label className="mt-2.5 inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={ignorePostDateShortcut}
                  onChange={(e) => setIgnorePostDateShortcut(e.target.checked)}
                  disabled={isScanning}
                  className="h-4 w-4 rounded border-slate-300 text-[#0284C7] focus:ring-[#0284C7]"
                />
                <span>
                  بررسی عمیق همه چت‌ها (حتی چت‌هایی که آخرین پیامشان قدیمی‌تر از تاریخ انتشار پست است)
                </span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isScanning ? (
                <button
                  type="button"
                  onClick={handleStopScan}
                  disabled={scanBusy}
                  className="inline-flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 whitespace-nowrap"
                >
                  <Square className="h-3.5 w-3.5" />
                  <span>توقف بررسی</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStartScan}
                  disabled={scanBusy || loading || loadingMore || isJobActive}
                  className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
                >
                  {scanBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ScanSearch className="h-4 w-4" />
                  )}
                  <span>
                    {activeScanForPost
                      ? 'بررسی مجدد ارسال‌نشده‌ها'
                      : 'تشخیص و شمارش ارسال‌نشده‌ها'}
                  </span>
                </button>
              )}
            </div>
          </div>

          {scanError && (
            <div
              role="alert"
              className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800"
            >
              {scanError}
            </div>
          )}

          {activeScanForPost && (
            <div className="mt-5 border-t border-slate-200 pt-5">
              {activeScanForPost.status === 'flood_wait' && (
                <div className="mb-4 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 tabular-nums">
                  <Clock className="h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    مکث موقت تلگرام هنگام بررسی — ادامه خودکار تا{' '}
                    <strong>{formatPersianNumber(activeScanForPost.floodWaitSeconds)}</strong>{' '}
                    ثانیه دیگر...
                  </span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-4 py-3">
                  <span className="text-xs font-medium text-emerald-800">
                    ارسال نشده (هنوز نگرفته‌اند)
                  </span>
                  <p className="mt-1 text-2xl font-bold text-emerald-700 tabular-nums">
                    {formatPersianNumber(activeScanForPost.notSentIds.length)}
                  </p>
                </div>

                <div className="rounded-lg border border-sky-200 bg-sky-50/60 px-4 py-3">
                  <span className="text-xs font-medium text-sky-900">
                    قبلاً دریافت کرده‌اند
                  </span>
                  <p className="mt-1 text-2xl font-bold text-[#0284C7] tabular-nums">
                    {formatPersianNumber(activeScanForPost.alreadySentIds.length)}
                  </p>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                  <span className="text-xs text-slate-600">بررسی شده</span>
                  <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
                    {formatPersianNumber(activeScanForPost.checked)}{' '}
                    <span className="text-sm font-medium text-slate-500">
                      از {formatPersianNumber(activeScanForPost.total)}
                    </span>
                  </p>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                  <span className="text-xs text-slate-600">خطای بررسی</span>
                  <p className="mt-1 text-2xl font-bold text-slate-700 tabular-nums">
                    {formatPersianNumber(activeScanForPost.errorIds.length)}
                  </p>
                </div>
              </div>

              {isScanning && (
                <div className="mt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 tabular-nums">
                    <span className="flex items-center gap-2">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0284C7]" />
                      <span>
                        در حال بررسی چت‌ها...
                        {activeScanForPost.currentRecipientName
                          ? ` (${activeScanForPost.currentRecipientName})`
                          : ''}
                      </span>
                    </span>
                    <span className="font-semibold text-slate-900">
                      {formatPersianNumber(
                        activeScanForPost.total > 0
                          ? Math.round((activeScanForPost.checked / activeScanForPost.total) * 100)
                          : 0
                      )}
                      ٪
                    </span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-[#0284C7] transition-all duration-300"
                      style={{
                        width: `${
                          activeScanForPost.total > 0
                            ? Math.round((activeScanForPost.checked / activeScanForPost.total) * 100)
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {!isScanning && (
                <div className="mt-4 flex flex-col gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-xs leading-6 text-slate-700 tabular-nums">
                    {activeScanForPost.status === 'completed' ? 'بررسی کامل شد: ' : 'بررسی متوقف شد: '}
                    برای{' '}
                    <strong className="text-emerald-700">
                      {formatPersianNumber(activeScanForPost.notSentIds.length)} نفر
                    </strong>{' '}
                    هنوز این پیام ارسال نشده است و{' '}
                    <strong className="text-[#0284C7]">
                      {formatPersianNumber(activeScanForPost.alreadySentIds.length)} نفر
                    </strong>{' '}
                    قبلاً آن را دریافت کرده‌اند.
                    {activeScanForPost.instantNotSentCount > 0 && (
                      <span className="mt-0.5 block text-[11px] text-slate-500">
                        ({formatPersianNumber(activeScanForPost.instantNotSentCount)} چت به‌دلیل قدیمی‌تر بودن آخرین پیامشان از تاریخ انتشار پست به‌صورت آنی و بقیه با بررسی عمیق پیام‌های چت تشخیص داده شدند.)
                      </span>
                    )}
                  </p>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {activeScanForPost.notSentIds.length > 0 && (
                      <button
                        type="button"
                        onClick={handleSelectOnlyNotSent}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1] whitespace-nowrap"
                      >
                        <CheckSquare className="h-4 w-4" />
                        <span>
                          انتخاب فقط {formatPersianNumber(activeScanForPost.notSentIds.length)} نفر ارسال‌نشده
                        </span>
                      </button>
                    )}
                    {activeScanForPost.alreadySentIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setFilterSegment('already_sent')}
                        className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                      >
                        مشاهده قبلاً دریافت‌کرده‌ها ({formatPersianNumber(activeScanForPost.alreadySentIds.length)})
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-5 md:p-8">
        <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              چت‌های شخصی اکانت ({formatPersianNumber(chats.length)})
            </h2>
            <p className="mt-1.5 text-sm leading-6 text-slate-600">
              فهرست تمام گفت‌وگوهای خصوصی یک‌به‌یک (اصلی و آرشیوشده) اکانت شما. چت‌های مورد نظر را تیک بزنید یا همه را انتخاب کنید.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              userTouchedSelectionRef.current = false;
              runProgressiveFetch(true);
            }}
            disabled={loading || loadingMore}
            className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap self-start sm:self-auto"
          >
            <RefreshCw className={`h-4 w-4 ${loading || loadingMore ? 'animate-spin' : ''}`} />
            <span>{loading || loadingMore ? 'در حال دریافت...' : 'بروزرسانی کامل چت‌ها'}</span>
          </button>
        </div>

        {loadingMore && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-900">
            <div className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-[#0284C7] shrink-0" />
              <span className="tabular-nums">
                در حال دریافت چت‌های قدیمی‌تر... تا الان{' '}
                <strong>{formatPersianNumber(chats.length)}</strong> چت شخصی از میان{' '}
                <strong>{formatPersianNumber(scannedDialogs)}</strong> گفتگو پیدا شده است.
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                stopScanRef.current = true;
              }}
              className="rounded-md border border-sky-300 bg-white px-3 py-1 text-xs font-medium text-sky-800 hover:bg-sky-100 whitespace-nowrap"
            >
              توقف بارگذاری بیشتر
            </button>
          </div>
        )}

        {!loading && !loadingMore && hasMore && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-700">
            <span>هنوز چت‌های قدیمی‌تری در اکانت شما باقی مانده است.</span>
            <button
              type="button"
              onClick={() => runProgressiveFetch(false)}
              className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
            >
              ادامه دریافت چت‌های قدیمی‌تر
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-5 flex flex-col gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 sm:flex-row sm:items-center sm:justify-between"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => runProgressiveFetch(true)}
              disabled={loading || loadingMore}
              className="shrink-0 rounded-md bg-rose-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-rose-800 whitespace-nowrap"
            >
              تلاش مجدد
            </button>
          </div>
        )}

        <div className="mt-5 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(
              [
                ['humans', `کاربران واقعی (${formatPersianNumber(counts.humans)})`],
                ['contacts', `مخاطبین (${formatPersianNumber(counts.contacts)})`],
                ['archived', `آرشیو شده (${formatPersianNumber(counts.archived)})`],
                ['all_with_bots', `همه با ربات‌ها (${formatPersianNumber(counts.all_with_bots)})`],
                ...(activeScanForPost
                  ? ([
                      ['not_sent', `ارسال نشده (${formatPersianNumber(counts.not_sent)})`],
                      ['already_sent', `قبلاً دریافت کرده (${formatPersianNumber(counts.already_sent)})`],
                    ] as [FilterSegment, string][])
                  : []),
              ] as [FilterSegment, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilterSegment(key)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap tabular-nums ${
                  filterSegment === key
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700 whitespace-nowrap">
              <input
                type="checkbox"
                checked={excludeDeleted}
                onChange={(e) => setExcludeDeleted(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#0284C7] focus:ring-[#0284C7]"
              />
              <span>حذف اکانت‌های دیلیت‌شده</span>
            </label>

            <div className="relative min-w-[220px]">
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="جستجوی نام، یوزرنیم یا شماره..."
                className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0284C7] focus:outline-none focus:ring-2 focus:ring-[#0284C7]/20"
              />
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 tabular-nums">
            <span>
              نمایش {formatPersianNumber(filteredChats.length)} چت
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-semibold text-slate-900">
              {formatPersianNumber(selectedUserIds.size)} چت انتخاب‌شده برای ارسال
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSelectAllFiltered}
              disabled={filteredChats.length === 0 || allFilteredSelected}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0284C7] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#0369A1] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
            >
              <CheckSquare className="h-4 w-4" />
              <span>انتخاب همه ({formatPersianNumber(filteredChats.length)})</span>
            </button>
            <button
              type="button"
              onClick={handleClearAll}
              disabled={selectedUserIds.size === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
            >
              <Square className="h-4 w-4" />
              <span>لغو انتخاب همه</span>
            </button>
          </div>
        </div>

        <div className="mt-3 overflow-hidden rounded-lg border border-slate-200">
          {loading && chats.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-14 text-center">
              <Loader2 className="h-7 w-7 animate-spin text-[#0284C7]" />
              <p className="mt-3 text-sm font-medium text-slate-800">
                در حال دریافت چت‌های شخصی از تلگرام...
              </p>
              <p className="mt-1 text-xs text-slate-500">
                اولین دسته چت‌ها طی چند ثانیه نمایش داده می‌شود.
              </p>
            </div>
          ) : filteredChats.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
              <Users className="h-8 w-8 text-slate-300" />
              <p className="mt-2 text-sm font-medium text-slate-700">
                {chats.length === 0
                  ? 'هنوز چت شخصی پیدا نشد'
                  : 'چت شخصی متناسب با این فیلتر پیدا نشد'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {chats.length === 0
                  ? `تعداد کل گفتگوهای بررسی‌شده: ${formatPersianNumber(scannedDialogs)} مورد. دکمه زیر را برای بررسی مجدد بزنید.`
                  : 'می‌توانید تب «همه با ربات‌ها» را انتخاب کنید یا متن جستجو را پاک کنید.'}
              </p>
              {chats.length === 0 ? (
                <button
                  type="button"
                  onClick={() => runProgressiveFetch(true)}
                  className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#0284C7] px-4 py-2 text-xs font-medium text-white hover:bg-[#0369A1]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>دریافت مجدد چت‌ها</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setFilterSegment('all_with_bots');
                    setExcludeDeleted(false);
                    setSearchQuery('');
                  }}
                  className="mt-4 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  نمایش همه چت‌ها بدون فیلتر
                </button>
              )}
            </div>
          ) : (
            <div className="max-h-[440px] overflow-y-auto">
              <table className="w-full border-collapse text-right text-sm">
                <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <tr>
                    <th className="w-12 px-3 py-3 text-center">
                      <input
                        ref={headerCheckboxRef}
                        type="checkbox"
                        checked={allFilteredSelected}
                        onChange={handleToggleHeaderCheckbox}
                        aria-label="انتخاب همه چت‌های نمایش‌داده‌شده"
                        title="انتخاب همه"
                        className="h-5 w-5 cursor-pointer rounded border-slate-300 text-[#0284C7] focus:ring-[#0284C7]"
                      />
                    </th>
                    <th className="px-3 py-3">نام چت / مخاطب</th>
                    <th className="hidden px-3 py-3 sm:table-cell">نام کاربری</th>
                    <th className="hidden px-3 py-3 md:table-cell">آخرین پیام</th>
                    <th className="px-3 py-3 text-left">وضعیت</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredChats.map((chat) => {
                    const checked = selectedUserIds.has(chat.id);
                    return (
                      <tr
                        key={chat.id}
                        onClick={() => toggleUser(chat.id)}
                        className={`h-12 cursor-pointer transition-colors ${
                          checked ? 'bg-[#0284C7]/[0.06]' : 'bg-white hover:bg-slate-50'
                        }`}
                      >
                        <td
                          className="px-3 py-2.5 text-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleUser(chat.id)}
                            aria-label={`انتخاب ${chat.fullName}`}
                            className="h-5 w-5 cursor-pointer rounded border-slate-300 text-[#0284C7] focus:ring-[#0284C7]"
                          />
                        </td>
                        <td className="max-w-[200px] px-3 py-2.5">
                          <div className="truncate font-medium text-slate-900">
                            {chat.fullName}
                          </div>
                          {chat.username && (
                            <div dir="ltr" className="truncate font-mono text-[11px] text-slate-500 sm:hidden">
                              @{chat.username}
                            </div>
                          )}
                        </td>
                        <td className="hidden px-3 py-2.5 font-mono text-xs text-slate-600 sm:table-cell">
                          {chat.username ? (
                            <span dir="ltr">@{chat.username}</span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="hidden px-3 py-2.5 text-xs text-slate-500 tabular-nums md:table-cell">
                          {formatPersianDate(chat.lastMessageDate)}
                        </td>
                        <td className="px-3 py-2.5 text-left text-xs whitespace-nowrap">
                          {alreadySentSet.has(chat.id) ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-[#0284C7]">
                              <CheckCheck className="h-3.5 w-3.5 shrink-0" />
                              <span>قبلاً دریافت کرده</span>
                            </span>
                          ) : notSentSet.has(chat.id) ? (
                            <span className="font-semibold text-emerald-700">ارسال نشده</span>
                          ) : scanErrorSet.has(chat.id) ? (
                            <span className="text-amber-700">نیاز به بررسی مجدد</span>
                          ) : (
                            <span className="text-slate-500">
                              {[
                                chat.isBot ? 'ربات' : 'شخصی',
                                chat.isContact ? 'مخاطب' : null,
                                chat.isArchived ? 'آرشیو' : null,
                                chat.isDeleted ? 'حذف‌شده' : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 md:p-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">تنظیمات زمان‌بندی و ایمنی ارسال</h3>
            <p className="mt-1 text-xs leading-6 text-slate-500">
              ارسال را در طول چند ساعت پخش کنید تا سرعت به‌صورت خودکار ایمن و طبیعی تنظیم شود.
            </p>
          </div>

          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setPacingMode('duration')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                pacingMode === 'duration'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              پخش در چند ساعت
            </button>
            <button
              type="button"
              onClick={() => setPacingMode('manual')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                pacingMode === 'manual'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              تاخیر دستی (ثانیه)
            </button>
          </div>
        </div>

        <div className="mt-5 border-b border-slate-200 pb-6">
          {pacingMode === 'duration' ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                {DURATION_PRESETS.map((hrs) => {
                  const active = durationHours === hrs;
                  return (
                    <button
                      key={hrs}
                      type="button"
                      onClick={() => setDurationHours(hrs)}
                      className={`rounded-lg border px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
                        active
                          ? 'border-[#0284C7] bg-[#0284C7] text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      ارسال در {formatPersianNumber(hrs)} ساعت
                    </button>
                  );
                })}

                <div className="flex items-center gap-2 pr-1">
                  <label htmlFor="custom-hours" className="text-xs text-slate-600 whitespace-nowrap">
                    دلخواه:
                  </label>
                  <input
                    id="custom-hours"
                    type="number"
                    min={1}
                    max={72}
                    step={1}
                    dir="ltr"
                    value={durationHours}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v >= 1 && v <= 72) {
                        setDurationHours(Math.round(v));
                      }
                    }}
                    className="w-20 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-center font-mono text-xs text-slate-900 focus:border-[#0284C7] focus:outline-none focus:ring-2 focus:ring-[#0284C7]/20"
                  />
                  <span className="text-xs text-slate-500">ساعت</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700 tabular-nums">
                <span>
                  فاصله خودکار بین هر چت:{' '}
                  <strong className="text-slate-900">
                    {formatPersianDecimal(computedDelaySeconds)} ثانیه
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  سرعت متوسط:{' '}
                  <strong className="text-slate-900">
                    حدود {formatPersianNumber(chatsPerHour)} چت در ساعت
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  نوسان تصادفی طبیعی برای جلوگیری از الگوی رباتی فعال است
                </span>
              </div>
            </div>
          ) : (
            <div className="max-w-md">
              <div className="flex items-center justify-between text-sm">
                <label htmlFor="delay-range" className="font-medium text-slate-800">
                  فاصله بین هر فوروارد
                </label>
                <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                  {formatPersianNumber(delaySeconds)} ثانیه
                </span>
              </div>
              <input
                id="delay-range"
                type="range"
                min={2}
                max={60}
                step={1}
                value={delaySeconds}
                onChange={(e) => setDelaySeconds(Number(e.target.value))}
                className="mt-3 w-full accent-[#0284C7]"
              />
              <div className="mt-1 flex justify-between text-[11px] text-slate-400">
                <span>سریع (۲ ثانیه)</span>
                <span>ایمن (۱۰ تا ۲۰ ثانیه)</span>
                <span>بسیار آرام (۶۰ ثانیه)</span>
              </div>
            </div>
          )}

          <div className="mt-6 grid grid-cols-1 gap-6 sm:grid-cols-2">
            <div className="space-y-3">
              <span className="block text-sm font-medium text-slate-800">نحوه نمایش منبع پیام</span>
              <label className="flex cursor-pointer items-center gap-2.5 text-xs text-slate-700">
                <input
                  type="radio"
                  name="forward-mode"
                  checked={!dropAuthor}
                  onChange={() => setDropAuthor(false)}
                  className="h-4 w-4 text-[#0284C7] focus:ring-[#0284C7]"
                />
                <span>فوروارد رسمی (با نام کانال در بالای پیام)</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2.5 text-xs text-slate-700">
                <input
                  type="radio"
                  name="forward-mode"
                  checked={dropAuthor}
                  onChange={() => setDropAuthor(true)}
                  className="h-4 w-4 text-[#0284C7] focus:ring-[#0284C7]"
                />
                <span>ارسال بدون برچسب «فوروارد شده از»</span>
              </label>
            </div>

            <div className="space-y-3">
              <span className="block text-sm font-medium text-slate-800">گزینه‌های اعلان و جلوگیری از تکرار</span>
              <label className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={skipAlreadyDelivered}
                  onChange={(e) => setSkipAlreadyDelivered(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-[#0284C7] focus:ring-[#0284C7]"
                />
                <span>
                  <strong className="font-semibold text-slate-900">
                    رد کردن خودکار کسانی که قبلاً این پیام را دریافت کرده‌اند
                  </strong>
                  <span className="mt-0.5 block text-[11px] leading-5 text-slate-500">
                    آخرین پیام‌های چت مخاطب در تلگرام و تاریخچه سرور بررسی می‌شود و افراد تکراری بدون تاخیر رد می‌شوند.
                  </span>
                </span>
              </label>
              <label className="flex cursor-pointer items-center gap-2.5 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={silent}
                  onChange={(e) => setSilent(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-[#0284C7] focus:ring-[#0284C7]"
                />
                <span>ارسال بی‌صدا (بدون زنگ اعلان برای مخاطب)</span>
              </label>
            </div>
          </div>
        </div>

        <div className="mt-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-xs text-slate-600 tabular-nums">
            {selectedPost ? (
              <span>
                پیام #{selectedPost.messageId} از «{selectedPost.channelTitle}» به{' '}
                <strong className="text-slate-900">
                  {formatPersianNumber(selectedUserIds.size)} چت شخصی
                </strong>{' '}
                (مدت زمان کل: حدود{' '}
                <strong className="text-slate-900">
                  {formatPersianDuration(estimatedTotalSeconds)}
                </strong>
                )
              </span>
            ) : (
              <span className="text-amber-700">
                هنوز پیامی از کانال در مرحله ۲ انتخاب نشده است.
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={handleStartClick}
            disabled={
              starting ||
              isJobActive ||
              !selectedPost ||
              selectedUserIds.size === 0 ||
              selectedPost.noforwards
            }
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#0284C7] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#0369A1] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
          >
            {starting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            <span>
              شروع فوروارد به {formatPersianNumber(selectedUserIds.size)} چت
            </span>
          </button>
        </div>
      </section>
    </div>
  );
}
