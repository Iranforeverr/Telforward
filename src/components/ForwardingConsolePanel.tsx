import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCheck,
  CheckCircle2,
  Clock,
  History,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
} from 'lucide-react';
import type {
  DeliveryStatus,
  ForwardingJobState,
  ForwardingJobSummary,
  JobStatus,
} from '../../shared/types';
import {
  formatPersianDate,
  formatPersianDecimal,
  formatPersianDuration,
  formatPersianNumber,
} from '../lib/formatters';

interface ForwardingConsolePanelProps {
  job: ForwardingJobState | null;
  jobHistory: ForwardingJobSummary[];
  activeJobId: string | null;
  onPause: () => Promise<void>;
  onResume: () => Promise<void>;
  onStop: () => Promise<void>;
  onSelectJob: (jobId: string) => Promise<void>;
  onResumeRemaining: (jobId: string, targetDurationHours: number | null) => Promise<void>;
  onRefreshHistory: () => Promise<void>;
  onGoToChats: () => void;
}

type LogFilter = 'all' | DeliveryStatus;

const RESUME_DURATION_OPTIONS = [6, 12, 18, 24] as const;

function getShortStatusLabel(status: JobStatus): string {
  switch (status) {
    case 'running':
      return 'در حال اجرا';
    case 'paused':
      return 'متوقف موقت';
    case 'flood_wait':
      return 'در انتظار محدودیت تلگرام';
    case 'completed':
      return 'تکمیل شده';
    case 'stopped':
      return 'متوقف شده';
    default:
      return 'آماده';
  }
}

export function ForwardingConsolePanel({
  job,
  jobHistory,
  activeJobId,
  onPause,
  onResume,
  onStop,
  onSelectJob,
  onResumeRemaining,
  onRefreshHistory,
  onGoToChats,
}: ForwardingConsolePanelProps) {
  const [filter, setFilter] = useState<LogFilter>('all');
  const [busyAction, setBusyAction] = useState(false);
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [refreshingHistory, setRefreshingHistory] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [resumeHours, setResumeHours] = useState<number>(12);

  const filteredLogs = useMemo(() => {
    if (!job) return [];
    if (filter === 'all') return job.logs;
    return job.logs.filter((entry) => entry.status === filter);
  }, [job, filter]);

  async function runAction(fn: () => Promise<void>, jobId?: string) {
    setActionError(null);
    setBusyAction(true);
    if (jobId) setBusyJobId(jobId);
    try {
      await fn();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'خطا در اجرای دستور');
    } finally {
      setBusyAction(false);
      setBusyJobId(null);
    }
  }

  async function handleRefreshHistory() {
    setRefreshingHistory(true);
    setActionError(null);
    try {
      await onRefreshHistory();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'خطا در بروزرسانی تاریخچه');
    } finally {
      setRefreshingHistory(false);
    }
  }

  const isViewingActiveJob = Boolean(job && activeJobId && job.id === activeJobId);
  const hasOtherActiveJob = Boolean(activeJobId && (!job || job.id !== activeJobId));

  const alreadySentCount = job ? job.alreadySent || 0 : 0;
  const processed = job ? job.sent + alreadySentCount + job.failed + job.skipped : 0;
  const percent = job && job.total > 0 ? Math.round((processed / job.total) * 100) : 0;
  const pendingCount = job ? Math.max(0, job.total - processed) : 0;
  const remainingNotDeliveredCount = job
    ? job.logs.filter((l) => l.status !== 'sent' && l.status !== 'already_sent').length
    : 0;
  const isRunning = Boolean(job && (job.status === 'running' || job.status === 'flood_wait'));
  const isPaused = Boolean(job && job.status === 'paused');
  const isFinished = Boolean(job && (job.status === 'completed' || job.status === 'stopped'));

  function renderJobStatusText() {
    switch (job?.status) {
      case 'running':
        return 'در حال فوروارد پیام‌ها';
      case 'paused':
        return 'متوقف شده موقت (در انتظار ادامه)';
      case 'flood_wait':
        return `محدودیت موقت تلگرام — ادامه خودکار تا ${formatPersianNumber(job.floodWaitSeconds)} ثانیه دیگر`;
      case 'completed':
        return 'عملیات ارسال به پایان رسید';
      case 'stopped':
        return 'عملیات متوقف شده است (قابل ادامه برای باقی‌مانده‌ها)';
      default:
        return 'آماده';
    }
  }

  return (
    <div className="space-y-6">
      {!job ? (
        <section className="rounded-xl border border-slate-200 bg-white p-8 text-center">
          <h2 className="text-lg font-bold text-slate-900">گزارش عملیات ارسال</h2>
          <p className="mt-2 text-sm text-slate-600">
            هنوز هیچ عملیات فورواردی برای نمایش انتخاب نشده است. پس از شروع ارسال، روند کار به صورت زنده اینجا نمایش داده می‌شود.
          </p>
          <button
            type="button"
            onClick={onGoToChats}
            className="mt-5 rounded-lg bg-[#0284C7] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#0369A1] whitespace-nowrap"
          >
            رفتن به لیست چت‌های شخصی
          </button>
        </section>
      ) : (
        <section className="rounded-xl border border-slate-200 bg-white p-6 md:p-8">
          {hasOtherActiveJob && activeJobId && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-900">
              <span>شما در حال مشاهده یک گزارش قدیمی هستید. یک عملیات دیگر هم‌اکنون در حال اجراست.</span>
              <button
                type="button"
                onClick={() => runAction(() => onSelectJob(activeJobId), activeJobId)}
                disabled={busyAction}
                className="rounded-md bg-[#0284C7] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0369A1] whitespace-nowrap"
              >
                بازگشت به عملیات فعال
              </button>
            </div>
          )}

          <div className="flex flex-col gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="text-xl font-bold text-slate-900">
                {isViewingActiveJob ? 'مانیتورینگ و گزارش زنده ارسال' : 'گزارش عملیات ارسال'}
              </h2>
              <p className="mt-1.5 text-sm font-medium text-slate-700">{renderJobStatusText()}</p>
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                {job.sourceChannelTitle && (
                  <>
                    <span className="font-medium text-slate-700">
                      کانال: {job.sourceChannelTitle} (پیام #{job.messageIds?.[0] ?? '—'})
                    </span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span>
                  {job.targetDurationHours
                    ? `زمان‌بندی: پخش در ${formatPersianDecimal(job.targetDurationHours)} ساعت`
                    : 'زمان‌بندی: فاصله دستی'}
                </span>
                <span aria-hidden="true">·</span>
                <span>فاصله متوسط: {formatPersianDecimal(job.delaySeconds)} ثانیه</span>
                {pendingCount > 0 && !isFinished && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      باقی‌مانده تقریبی: {formatPersianDuration(pendingCount * job.delaySeconds)}
                    </span>
                  </>
                )}
              </div>
              {job.currentRecipientName && isRunning && (
                <p className="mt-1.5 text-xs text-slate-500">
                  مخاطب فعلی:{' '}
                  <span className="font-semibold text-slate-800">{job.currentRecipientName}</span>
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {isRunning && isViewingActiveJob && (
                <button
                  type="button"
                  onClick={() => runAction(onPause)}
                  disabled={busyAction}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Pause className="h-4 w-4" />
                  <span>توقف موقت</span>
                </button>
              )}

              {isPaused && isViewingActiveJob && (
                <button
                  type="button"
                  onClick={() => runAction(onResume)}
                  disabled={busyAction}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0284C7] px-4 py-2 text-sm font-medium text-white hover:bg-[#0369A1] whitespace-nowrap"
                >
                  <Play className="h-4 w-4" />
                  <span>ادامه ارسال</span>
                </button>
              )}

              {(isRunning || isPaused) && isViewingActiveJob && (
                <button
                  type="button"
                  onClick={() => runAction(onStop)}
                  disabled={busyAction}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-medium text-rose-700 hover:bg-rose-100 whitespace-nowrap"
                >
                  <Square className="h-4 w-4" />
                  <span>لغو کامل</span>
                </button>
              )}
            </div>
          </div>

          {isFinished && remainingNotDeliveredCount > 0 && !activeJobId && (
            <div className="mt-5 flex flex-col gap-3 rounded-lg border border-sky-200 bg-sky-50/70 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-xs leading-6 text-slate-700">
                <p className="font-semibold text-slate-900">
                  تعداد {formatPersianNumber(remainingNotDeliveredCount)} نفر از این لیست هنوز پیام را دریافت نکرده‌اند
                </p>
                <p className="text-slate-600">
                  با زدن دکمه ادامه، فقط برای افراد باقی‌مانده ارسال می‌شود و کسانی که قبلاً دریافت کرده‌اند خودکار رد می‌شوند.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <select
                  aria-label="مدت زمان ارسال باقی‌مانده‌ها"
                  value={resumeHours}
                  onChange={(e) => setResumeHours(Number(e.target.value))}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-[#0284C7] focus:outline-none"
                >
                  {RESUME_DURATION_OPTIONS.map((hrs) => (
                    <option key={hrs} value={hrs}>
                      پخش در {formatPersianNumber(hrs)} ساعت
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() =>
                    runAction(() => onResumeRemaining(job.id, resumeHours), job.id)
                  }
                  disabled={busyAction}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 whitespace-nowrap"
                >
                  {busyJobId === job.id ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <RotateCcw className="h-4 w-4" />
                  )}
                  <span>
                    ادامه ارسال برای {formatPersianNumber(remainingNotDeliveredCount)} نفر باقی‌مانده
                  </span>
                </button>
              </div>
            </div>
          )}

          {actionError && (
            <div
              role="alert"
              className="mt-5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
            >
              {actionError}
            </div>
          )}

          {job.status === 'flood_wait' && (
            <div className="mt-5 flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <Clock className="h-5 w-5 shrink-0 text-amber-600" />
              <span>
                تلگرام برای جلوگیری از اسپم درخواست مکث داده است. سیستم به صورت خودکار پس از{' '}
                <strong className="font-mono tabular-nums">
                  {formatPersianNumber(job.floodWaitSeconds)}
                </strong>{' '}
                ثانیه ارسال را از سر می‌گیرد.
              </span>
            </div>
          )}

          <div className="mt-6 grid grid-cols-2 gap-4 border-b border-slate-200 pb-6 sm:grid-cols-5">
            <div>
              <span className="text-xs text-slate-500">کل چت‌های هدف</span>
              <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
                {formatPersianNumber(job.total)}
              </p>
            </div>
            <div>
              <span className="text-xs text-emerald-700">ارسال موفق</span>
              <p className="mt-1 text-2xl font-bold text-emerald-700 tabular-nums">
                {formatPersianNumber(job.sent)}
              </p>
            </div>
            <div>
              <span className="text-xs text-[#0284C7]">قبلاً دریافت کرده</span>
              <p className="mt-1 text-2xl font-bold text-[#0284C7] tabular-nums">
                {formatPersianNumber(alreadySentCount)}
              </p>
            </div>
            <div>
              <span className="text-xs text-rose-700">ناموفق</span>
              <p className="mt-1 text-2xl font-bold text-rose-700 tabular-nums">
                {formatPersianNumber(job.failed)}
              </p>
            </div>
            <div>
              <span className="text-xs text-slate-500">در صف انتظار</span>
              <p className="mt-1 text-2xl font-bold text-slate-700 tabular-nums">
                {formatPersianNumber(pendingCount)}
              </p>
            </div>
          </div>

          <div className="mt-5">
            <div className="flex items-center justify-between text-xs text-slate-600 tabular-nums">
              <span>پیشرفت کل عملیات</span>
              <span className="font-semibold text-slate-900">
                {formatPersianNumber(percent)}٪ ({formatPersianNumber(processed)} از{' '}
                {formatPersianNumber(job.total)})
              </span>
            </div>
            <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-[#0284C7] transition-all duration-300"
                style={{ width: `${percent}%` }}
              />
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(
                [
                  ['all', 'همه'],
                  ['sent', 'موفق'],
                  ['already_sent', 'قبلاً ارسال‌شده'],
                  ['failed', 'ناموفق'],
                  ['pending', 'در صف'],
                ] as [LogFilter, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    filter === key
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <span className="text-xs text-slate-500 tabular-nums">
              نمایش {formatPersianNumber(filteredLogs.length)} رکورد
            </span>
          </div>

          <div className="mt-3 overflow-hidden rounded-lg border border-slate-200">
            <div className="max-h-[380px] overflow-y-auto">
              <table className="w-full border-collapse text-right text-sm">
                <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-3.5 py-2.5">گیرنده</th>
                    <th className="hidden px-3.5 py-2.5 sm:table-cell">نام کاربری</th>
                    <th className="px-3.5 py-2.5">وضعیت ارسال</th>
                    <th className="hidden px-3.5 py-2.5 md:table-cell">زمان</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredLogs.map((entry) => (
                    <tr key={entry.userId} className="bg-white">
                      <td className="px-3.5 py-2.5 font-medium text-slate-900">
                        {entry.fullName}
                      </td>
                      <td className="hidden px-3.5 py-2.5 font-mono text-xs text-slate-500 sm:table-cell">
                        {entry.username ? <span dir="ltr">@{entry.username}</span> : '—'}
                      </td>
                      <td className="px-3.5 py-2.5 text-xs">
                        {entry.status === 'sent' && (
                          <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                            <span>ارسال شد</span>
                          </span>
                        )}
                        {entry.status === 'already_sent' && (
                          <span className="inline-flex items-center gap-1.5 font-medium text-[#0284C7]">
                            <CheckCheck className="h-3.5 w-3.5 shrink-0" />
                            <span>قبلاً دریافت کرده (رد شد)</span>
                          </span>
                        )}
                        {entry.status === 'failed' && (
                          <div className="flex items-start gap-1.5 text-rose-700">
                            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>{entry.error || 'خطا در ارسال'}</span>
                          </div>
                        )}
                        {entry.status === 'pending' && (
                          <span className="inline-flex items-center gap-1.5 text-slate-500">
                            <Clock className="h-3.5 w-3.5 shrink-0" />
                            <span>در صف ارسال</span>
                          </span>
                        )}
                        {entry.status === 'skipped' && (
                          <span className="text-slate-500">متوقف شده (باقی‌مانده)</span>
                        )}
                      </td>
                      <td className="hidden px-3.5 py-2.5 text-xs text-slate-500 tabular-nums md:table-cell">
                        {entry.status === 'pending'
                          ? '—'
                          : formatPersianDate(entry.timestamp, true)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-6 md:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div className="flex items-center gap-2">
            <History className="h-5 w-5 text-slate-600" />
            <div>
              <h3 className="text-base font-bold text-slate-900">
                درخواست‌های قبلی و فعال این اکانت ({formatPersianNumber(jobHistory.length)})
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                هر زمان با شماره تلفن یا سشن وارد شوید، تمام عملیات‌های این اکانت اینجا نمایش داده می‌شوند و می‌توانید ادامه دهید یا کنترل کنید.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleRefreshHistory}
            disabled={refreshingHistory}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshingHistory ? 'animate-spin' : ''}`} />
            <span>بروزرسانی</span>
          </button>
        </div>

        {jobHistory.length === 0 ? (
          <div className="py-8 text-center">
            <p className="text-sm font-medium text-slate-700">
              هنوز هیچ درخواست فورواردی برای این اکانت در تاریخچه سرور ثبت نشده است.
            </p>
            <p className="mt-1.5 text-xs leading-6 text-slate-500">
              از این به بعد هر عملیات ارسالی که شروع کنید به‌صورت خودکار اینجا ذخیره می‌شود تا حتی پس از بستن مرورگر یا ورود مجدد بتوانید وضعیتش را ببینید و باقی‌مانده‌ها را ادامه دهید.
            </p>
          </div>
        ) : (
          <div className="mt-4 divide-y divide-slate-100">
            {jobHistory.map((item) => {
              const isSelected = job?.id === item.id;
              const isLive = activeJobId === item.id;
              const canResume =
                !activeJobId &&
                item.remaining > 0 &&
                (item.status === 'stopped' || item.status === 'completed');

              return (
                <div
                  key={item.id}
                  className={`flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between ${
                    isSelected ? 'bg-[#0284C7]/[0.03] -mx-3 px-3 rounded-lg' : ''
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-semibold text-slate-900">
                        {item.sourceChannelTitle}
                      </span>
                      <span className="font-mono text-xs text-slate-500">
                        #{item.messageIds?.[0] ?? '—'}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span
                        className={`text-xs font-semibold ${
                          isLive
                            ? 'text-[#0284C7]'
                            : item.status === 'completed'
                              ? 'text-emerald-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {getShortStatusLabel(item.status)}
                      </span>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                      <span>ارسال موفق: {formatPersianNumber(item.sent)}</span>
                      {item.alreadySent > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>قبلاً دریافت کرده: {formatPersianNumber(item.alreadySent)}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>باقی‌مانده: {formatPersianNumber(item.remaining)}</span>
                      <span aria-hidden="true">·</span>
                      <span>کل: {formatPersianNumber(item.total)}</span>
                      {item.startedAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{formatPersianDate(item.startedAt, true)}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => runAction(() => onSelectJob(item.id), item.id)}
                      disabled={busyAction || isSelected}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                    >
                      {isSelected ? 'در حال نمایش' : isLive ? 'کنترل عملیات فعال' : 'مشاهده گزارش'}
                    </button>

                    {canResume && (
                      <button
                        type="button"
                        onClick={() =>
                          runAction(
                            () =>
                              onResumeRemaining(
                                item.id,
                                item.targetDurationHours || resumeHours
                              ),
                            item.id
                          )
                        }
                        disabled={busyAction}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#0284C7] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 whitespace-nowrap"
                      >
                        {busyJobId === item.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="h-3.5 w-3.5" />
                        )}
                        <span>ادامه برای {formatPersianNumber(item.remaining)} باقی‌مانده</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
