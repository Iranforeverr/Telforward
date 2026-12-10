import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Pause,
  Play,
  RotateCcw,
  Square,
} from 'lucide-react';
import type { DeliveryStatus, ForwardingJobState } from '../../shared/types';
import {
  formatPersianDate,
  formatPersianDecimal,
  formatPersianDuration,
  formatPersianNumber,
} from '../lib/formatters';

interface ForwardingConsolePanelProps {
  job: ForwardingJobState | null;
  onPause: () => Promise<void>;
  onResume: () => Promise<void>;
  onStop: () => Promise<void>;
  onRetryFailed: (failedUserIds: string[]) => Promise<void>;
  onGoToChats: () => void;
}

type LogFilter = 'all' | DeliveryStatus;

export function ForwardingConsolePanel({
  job,
  onPause,
  onResume,
  onStop,
  onRetryFailed,
  onGoToChats,
}: ForwardingConsolePanelProps) {
  const [filter, setFilter] = useState<LogFilter>('all');
  const [busyAction, setBusyAction] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const filteredLogs = useMemo(() => {
    if (!job) return [];
    if (filter === 'all') return job.logs;
    return job.logs.filter((entry) => entry.status === filter);
  }, [job, filter]);

  if (!job) {
    return (
      <section className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <h2 className="text-lg font-bold text-slate-900">گزارش عملیات ارسال</h2>
        <p className="mt-2 text-sm text-slate-600">
          هنوز هیچ عملیات فورواردی شروع نشده است. پس از انتخاب پیام کانال و چت‌های شخصی، روند ارسال به صورت زنده اینجا نمایش داده می‌شود.
        </p>
        <button
          type="button"
          onClick={onGoToChats}
          className="mt-5 rounded-lg bg-[#0284C7] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#0369A1] whitespace-nowrap"
        >
          بازگشت به لیست چت‌های شخصی
        </button>
      </section>
    );
  }

  const processed = job.sent + job.failed + job.skipped;
  const percent = job.total > 0 ? Math.round((processed / job.total) * 100) : 0;
  const pendingCount = Math.max(0, job.total - processed);
  const isRunning = job.status === 'running' || job.status === 'flood_wait';
  const isPaused = job.status === 'paused';
  const isFinished = job.status === 'completed' || job.status === 'stopped';
  const failedUserIds = job.logs
    .filter((l) => l.status === 'failed' || l.status === 'skipped')
    .map((l) => l.userId);

  async function runAction(fn: () => Promise<void>) {
    setActionError(null);
    setBusyAction(true);
    try {
      await fn();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'خطا در اجرای دستور');
    } finally {
      setBusyAction(false);
    }
  }

  function renderJobStatusText() {
    switch (job?.status) {
      case 'running':
        return 'در حال فوروارد پیام‌ها';
      case 'paused':
        return 'متوقف شده موقت (در انتظار ادامه)';
      case 'flood_wait':
        return `محدودیت موقت تلگرام — ادامه خودکار تا ${formatPersianNumber(job.floodWaitSeconds)} ثانیه دیگر`;
      case 'completed':
        return 'عملیات ارسال با موفقیت به پایان رسید';
      case 'stopped':
        return 'عملیات توسط کاربر لغو شد';
      default:
        return 'آماده';
    }
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 md:p-8">
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900">مانیتورینگ و گزارش زنده ارسال</h2>
          <p className="mt-1.5 text-sm font-medium text-slate-700">{renderJobStatusText()}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
            <span>
              {job.targetDurationHours
                ? `زمان‌بندی: پخش در ${formatPersianDecimal(job.targetDurationHours)} ساعت`
                : 'زمان‌بندی: فاصله دستی'}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              فاصله متوسط: {formatPersianDecimal(job.delaySeconds)} ثانیه
            </span>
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
            <p className="mt-1 text-xs text-slate-500">
              مخاطب فعلی: <span className="font-semibold text-slate-800">{job.currentRecipientName}</span>
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isRunning && (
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

          {isPaused && (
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

          {(isRunning || isPaused) && (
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

          {isFinished && failedUserIds.length > 0 && (
            <button
              type="button"
              onClick={() => runAction(() => onRetryFailed(failedUserIds))}
              disabled={busyAction}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0284C7] px-4 py-2 text-sm font-medium text-white hover:bg-[#0369A1] whitespace-nowrap"
            >
              <RotateCcw className="h-4 w-4" />
              <span>ارسال مجدد به {formatPersianNumber(failedUserIds.length)} مورد ناموفق</span>
            </button>
          )}
        </div>
      </div>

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

      <div className="mt-6 grid grid-cols-2 gap-4 border-b border-slate-200 pb-6 sm:grid-cols-4">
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
        <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          {(
            [
              ['all', 'همه'],
              ['sent', 'موفق'],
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
                      <span className="text-slate-500">لغو شده</span>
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
  );
}
