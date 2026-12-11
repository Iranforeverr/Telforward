import { useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogOut,
  Phone,
  ShieldCheck,
} from 'lucide-react';
import type {
  AccountProfile,
  AuthStage,
  ForwardingJobState,
} from '../../shared/types';
import { telegramApi } from '../lib/api';
import { formatPersianNumber } from '../lib/formatters';

interface AccountConnectPanelProps {
  token: string | null;
  authStage: AuthStage;
  user: AccountProfile | null;
  activeJob?: ForwardingJobState | null;
  jobHistoryCount?: number;
  onSessionToken: (token: string | null) => void;
  onAuthStage: (stage: AuthStage) => void;
  onUserLoaded: (user: AccountProfile | null) => void;
  onOpenApiGuide: () => void;
  onProceedNext: () => void;
  onGoToConsole?: () => void;
}

type LoginMode = 'phone' | 'session';

export function AccountConnectPanel({
  token,
  authStage,
  user,
  activeJob = null,
  jobHistoryCount = 0,
  onSessionToken,
  onAuthStage,
  onUserLoaded,
  onOpenApiGuide,
  onProceedNext,
  onGoToConsole,
}: AccountConnectPanelProps) {
  const [loginMode, setLoginMode] = useState<LoginMode>('phone');
  const [apiId, setApiId] = useState('');
  const [apiHash, setApiHash] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [phoneCode, setPhoneCode] = useState('');
  const [isCodeViaApp, setIsCodeViaApp] = useState(true);
  const [password, setPassword] = useState('');
  const [passwordHint, setPasswordHint] = useState<string | null>(null);
  const [sessionInput, setSessionInput] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [exportedSession, setExportedSession] = useState<string | null>(null);
  const [showSessionText, setShowSessionText] = useState(false);
  const [copiedSession, setCopiedSession] = useState(false);

  async function handleSendCode(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await telegramApi.sendCode({ apiId, apiHash, phoneNumber });
      onSessionToken(res.token);
      setIsCodeViaApp(res.isCodeViaApp);
      onAuthStage('awaiting_code');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ارسال کد تایید');
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyCode(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    setError(null);
    setLoading(true);
    try {
      const res = await telegramApi.verifyCode(token, phoneCode);
      if (res.stage === 'awaiting_password') {
        setPasswordHint(res.passwordHint);
        onAuthStage('awaiting_password');
      } else {
        onUserLoaded(res.user);
        onAuthStage('connected');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در بررسی کد تایید');
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    setError(null);
    setLoading(true);
    try {
      const res = await telegramApi.verifyPassword(token, password);
      onUserLoaded(res.user);
      onAuthStage('connected');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'رمز تایید دومرحله‌ای اشتباه است');
    } finally {
      setLoading(false);
    }
  }

  async function handleConnectSession(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await telegramApi.connectWithSession({
        apiId,
        apiHash,
        sessionString: sessionInput,
      });
      onSessionToken(res.token);
      onUserLoaded(res.user);
      onAuthStage('connected');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در برقراری اتصال با رشته سشن');
    } finally {
      setLoading(false);
    }
  }

  async function handleExportSession() {
    if (!token) return;
    setError(null);
    setLoading(true);
    try {
      const res = await telegramApi.exportSession(token);
      setExportedSession(res.sessionString);
      setShowSessionText(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در استخراج رشته سشن');
    } finally {
      setLoading(false);
    }
  }

  async function handleCopySession() {
    if (!exportedSession) return;
    await navigator.clipboard.writeText(exportedSession);
    setCopiedSession(true);
    setTimeout(() => setCopiedSession(false), 2000);
  }

  async function handleDisconnect() {
    if (!token) return;
    setLoading(true);
    try {
      await telegramApi.disconnect(token);
    } catch {
      // ignore
    } finally {
      onSessionToken(null);
      onUserLoaded(null);
      onAuthStage('disconnected');
      setPhoneCode('');
      setPassword('');
      setExportedSession(null);
      setLoading(false);
    }
  }

  if (authStage === 'connected' && user) {
    return (
      <section className="rounded-xl border border-slate-200 bg-white p-6 md:p-8">
        <div className="flex flex-col gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-emerald-700">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>اتصال فعال با اکانت تلگرام برقرار است</span>
            </div>
            <h2 className="mt-2 text-xl font-bold text-slate-900">{user.fullName}</h2>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
              {user.username && (
                <>
                  <span dir="ltr" className="font-mono text-slate-700">
                    @{user.username}
                  </span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              {user.phone && (
                <>
                  <span dir="ltr" className="font-mono tabular-nums">
                    +{user.phone.replace(/^\+/, '')}
                  </span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              <span className="font-mono tabular-nums">شناسه: {user.id}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleDisconnect}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-rose-700 whitespace-nowrap"
            >
              <LogOut className="h-4 w-4" />
              <span>قطع اتصال</span>
            </button>
            <button
              type="button"
              onClick={onProceedNext}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0284C7] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#0369A1] whitespace-nowrap"
            >
              <span>ادامه: انتخاب پیام کانال</span>
            </button>
          </div>
        </div>

        {activeJob && onGoToConsole && (
          <div className="mt-6 flex flex-col gap-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-xs leading-6 text-sky-950 tabular-nums">
              <p className="text-sm font-bold text-slate-900">
                یک عملیات فوروارد برای این اکانت در حال اجراست
              </p>
              <p className="mt-0.5 text-slate-700">
                کانال «{activeJob.sourceChannelTitle}» · ارسال موفق:{' '}
                <strong>{formatPersianNumber(activeJob.sent)}</strong>
                {(activeJob.alreadySent || 0) > 0 && (
                  <>
                    {' '}
                    · قبلاً ارسال‌شده:{' '}
                    <strong>{formatPersianNumber(activeJob.alreadySent || 0)}</strong>
                  </>
                )}{' '}
                از کل <strong>{formatPersianNumber(activeJob.total)}</strong> چت
              </p>
            </div>
            <button
              type="button"
              onClick={onGoToConsole}
              className="shrink-0 rounded-lg bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1] whitespace-nowrap"
            >
              مشاهده و کنترل عملیات فعال
            </button>
          </div>
        )}

        {!activeJob && onGoToConsole && (
          <div className="mt-6 flex flex-col gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-xs text-slate-700 tabular-nums">
              {jobHistoryCount > 0 ? (
                <>
                  تعداد <strong>{formatPersianNumber(jobHistoryCount)}</strong> درخواست فوروارد قبلی برای این اکانت ذخیره شده است و می‌توانید باقی‌مانده آن‌ها را ادامه دهید.
                </>
              ) : (
                'درخواست‌های قبلی و در حال اجرای این اکانت در بخش «درخواست‌ها و گزارش» نمایش داده و کنترل می‌شوند.'
              )}
            </span>
            <button
              type="button"
              onClick={onGoToConsole}
              className="shrink-0 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap"
            >
              {jobHistoryCount > 0
                ? 'مشاهده و ادامه درخواست‌های قبلی'
                : 'باز کردن بخش درخواست‌های قبلی'}
            </button>
          </div>
        )}

        <div className="mt-6 space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                ذخیره کلید نشست برای ورود سریع بعدی (StringSession)
              </h3>
              <p className="mt-1 text-xs leading-6 text-slate-500">
                با ذخیره امن این رشته می‌توانید دفعات بعد بدون دریافت کد تایید مجدد مستقیماً متصل شوید. این کلید را در اختیار دیگران قرار ندهید.
              </p>
            </div>
            {!exportedSession && (
              <button
                type="button"
                onClick={handleExportSession}
                disabled={loading}
                className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 whitespace-nowrap"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>نمایش رشته سشن</span>
              </button>
            )}
          </div>

          {exportedSession && (
            <div className="space-y-3 border-t border-slate-100 pt-4">
              <div className="flex items-center gap-2">
                <input
                  type={showSessionText ? 'text' : 'password'}
                  readOnly
                  value={exportedSession}
                  dir="ltr"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 font-mono text-xs text-slate-800 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowSessionText((v) => !v)}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  title={showSessionText ? 'مخفی کردن' : 'نمایش'}
                >
                  {showSessionText ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
                <button
                  type="button"
                  onClick={handleCopySession}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>{copiedSession ? 'کپی شد' : 'کپی'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 md:p-8">
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900">اتصال به اکانت تلگرام</h2>
          <p className="mt-1.5 text-sm leading-6 text-slate-600">
            برای دریافت لیست چت‌های شخصی و فوروارد پیام کانال، ابتدا از طریق پروتکل رسمی MTProto به اکانت خود متصل شوید.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenApiGuide}
          className="text-xs font-medium text-[#0284C7] underline underline-offset-4 hover:text-[#0369A1] whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          چطور API ID و API Hash بگیرم؟
        </button>
      </div>

      {authStage === 'disconnected' && (
        <div className="mt-6">
          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setLoginMode('phone');
                setError(null);
              }}
              className={`rounded-md px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                loginMode === 'phone'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              ورود با شماره تلفن و کد تایید
            </button>
            <button
              type="button"
              onClick={() => {
                setLoginMode('session');
                setError(null);
              }}
              className={`rounded-md px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                loginMode === 'session'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              ورود سریع با رشته سشن (StringSession)
            </button>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          {error}
        </div>
      )}

      {authStage === 'disconnected' && loginMode === 'phone' && (
        <form onSubmit={handleSendCode} className="mt-6 space-y-5">
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="api-id" className="block text-sm font-medium text-slate-800">
                API ID
              </label>
              <input
                id="api-id"
                type="text"
                inputMode="numeric"
                required
                dir="ltr"
                placeholder="12345678"
                value={apiId}
                onChange={(e) => setApiId(e.target.value)}
                className="mt-2 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0284C7] focus:outline-none focus:ring-2 focus:ring-[#0284C7]/20"
              />
            </div>

            <div>
              <label htmlFor="api-hash" className="block text-sm font-medium text-slate-800">
                API Hash
              </label>
              <input
                id="api-hash"
                type="text"
                required
                dir="ltr"
                placeholder="0123456789abcdef0123456789abcdef"
                value={apiHash}
                onChange={(e) => setApiHash(e.target.value)}
                className="mt-2 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0284C7] focus:outline-none focus:ring-2 focus:ring-[#0284C7]/20"
              />
            </div>
          </div>

          <div>
            <label htmlFor="phone-number" className="block text-sm font-medium text-slate-800">
              شماره تلفن اکانت تلگرام (با کد کشور)
            </label>
            <div className="relative mt-2">
              <input
                id="phone-number"
                type="tel"
                required
                dir="ltr"
                placeholder="+989123456789"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pl-10 pr-3.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0284C7] focus:outline-none focus:ring-2 focus:ring-[#0284C7]/20"
              />
              <Phone className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            </div>
          </div>

          <div className="flex items-center justify-between pt-2">
            <span className="text-xs text-slate-500">
              کد تایید به تلگرام یا پیامک شما ارسال خواهد شد.
            </span>
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0284C7] px-6 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#0369A1] disabled:opacity-60 whitespace-nowrap"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>ارسال کد تایید</span>
            </button>
          </div>
        </form>
      )}

      {authStage === 'disconnected' && loginMode === 'session' && (
        <form onSubmit={handleConnectSession} className="mt-6 space-y-5">
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="s-api-id" className="block text-sm font-medium text-slate-800">
                API ID
              </label>
              <input
                id="s-api-id"
                type="text"
                inputMode="numeric"
                required
                dir="ltr"
                placeholder="12345678"
                value={apiId}
                onChange={(e) => setApiId(e.target.value)}
                className="mt-2 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0284C7] focus:outline-none focus:ring-2 focus:ring-[#0284C7]/20"
              />
            </div>

            <div>
              <label htmlFor="s-api-hash" className="block text-sm font-medium text-slate-800">
                API Hash
              </label>
              <input
                id="s-api-hash"
                type="text"
                required
                dir="ltr"
                placeholder="0123456789abcdef0123456789abcdef"
                value={apiHash}
                onChange={(e) => setApiHash(e.target.value)}
                className="mt-2 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0284C7] focus:outline-none focus:ring-2 focus:ring-[#0284C7]/20"
              />
            </div>
          </div>

          <div>
            <label htmlFor="session-str" className="block text-sm font-medium text-slate-800">
              رشته سشن (StringSession)
            </label>
            <textarea
              id="session-str"
              rows={3}
              required
              dir="ltr"
              placeholder="1BVtsOH..."
              value={sessionInput}
              onChange={(e) => setSessionInput(e.target.value)}
              className="mt-2 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0284C7] focus:outline-none focus:ring-2 focus:ring-[#0284C7]/20"
            />
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0284C7] px-6 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#0369A1] disabled:opacity-60 whitespace-nowrap"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>اتصال مستقیم</span>
            </button>
          </div>
        </form>
      )}

      {authStage === 'awaiting_code' && (
        <form onSubmit={handleVerifyCode} className="mt-6 space-y-5">
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
            {isCodeViaApp
              ? 'کد تایید ۵ رقمی به پیام‌های داخل اپلیکیشن تلگرام شما (از طرف Telegram) ارسال شد.'
              : 'کد تایید از طریق پیامک به شماره تلفن شما ارسال شد.'}
          </div>

          <div>
            <label htmlFor="otp-code" className="block text-sm font-medium text-slate-800">
              کد تایید تلگرام
            </label>
            <input
              id="otp-code"
              type="text"
              inputMode="numeric"
              required
              autoFocus
              dir="ltr"
              placeholder="12345"
              value={phoneCode}
              onChange={(e) => setPhoneCode(e.target.value)}
              className="mt-2 w-full max-w-xs rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-center font-mono text-lg tracking-widest text-slate-900 focus:border-[#0284C7] focus:outline-none focus:ring-2 focus:ring-[#0284C7]/20"
            />
          </div>

          <div className="flex items-center gap-3 pt-2">
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0284C7] px-6 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#0369A1] disabled:opacity-60 whitespace-nowrap"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>تایید و ورود</span>
            </button>
            <button
              type="button"
              onClick={handleDisconnect}
              disabled={loading}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              بازگشت و تغییر شماره
            </button>
          </div>
        </form>
      )}

      {authStage === 'awaiting_password' && (
        <form onSubmit={handleVerifyPassword} className="mt-6 space-y-5">
          <div className="flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#0284C7]" />
            <div>
              <p className="font-medium text-slate-900">تایید دومرحله‌ای (2FA) فعال است</p>
              <p className="mt-0.5 text-xs text-slate-600">
                رمز عبور ابری اکانت تلگرام خود را وارد کنید.
                {passwordHint ? ` (راهنمای رمز: ${passwordHint})` : ''}
              </p>
            </div>
          </div>

          <div>
            <label htmlFor="twofa-pass" className="block text-sm font-medium text-slate-800">
              رمز عبور تایید دومرحله‌ای
            </label>
            <input
              id="twofa-pass"
              type="password"
              required
              autoFocus
              dir="ltr"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-2 w-full max-w-sm rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-[#0284C7] focus:outline-none focus:ring-2 focus:ring-[#0284C7]/20"
            />
          </div>

          <div className="flex items-center gap-3 pt-2">
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0284C7] px-6 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#0369A1] disabled:opacity-60 whitespace-nowrap"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>تایید رمز و ورود</span>
            </button>
            <button
              type="button"
              onClick={handleDisconnect}
              disabled={loading}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              انصراف
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
