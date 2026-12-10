import { X, ExternalLink } from 'lucide-react';

interface ApiGuideModalProps {
  open: boolean;
  onClose: () => void;
}

export function ApiGuideModal({ open, onClose }: ApiGuideModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="api-guide-title"
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 pb-4">
          <h2 id="api-guide-title" className="text-base font-bold text-slate-900">
            راهنمای دریافت API ID و API Hash تلگرام
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
            aria-label="بستن راهنما"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ol className="mt-5 space-y-3.5 text-sm leading-7 text-slate-700">
          <li>
            <span className="font-semibold text-slate-900">۱. ورود به پنل رسمی تلگرام: </span>
            وارد نشانی{' '}
            <a
              href="https://my.telegram.org/apps"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono text-xs font-medium text-[#0284C7] underline underline-offset-4"
              dir="ltr"
            >
              my.telegram.org/apps
              <ExternalLink className="h-3 w-3" />
            </a>{' '}
            شوید و شماره موبایل خود را با کد کشور (مثل <span dir="ltr" className="font-mono">+98912...</span>) وارد کنید.
          </li>
          <li>
            <span className="font-semibold text-slate-900">۲. وارد کردن کد تایید: </span>
            کد تایید به خود اپلیکیشن تلگرام شما ارسال می‌شود (نه پیامک). آن را در سایت وارد کنید.
          </li>
          <li>
            <span className="font-semibold text-slate-900">۳. ساخت اپلیکیشن: </span>
            در بخش <span className="font-medium">API development tools</span> یک نام دلخواه (مثلاً{' '}
            <span dir="ltr" className="font-mono text-xs">MyForwarder</span>) وارد کرده و روی{' '}
            <span className="font-medium">Create application</span> بزنید.
          </li>
          <li>
            <span className="font-semibold text-slate-900">۴. کپی اطلاعات: </span>
            مقادیر <span dir="ltr" className="font-mono text-xs font-semibold">App api_id</span> (عدد) و{' '}
            <span dir="ltr" className="font-mono text-xs font-semibold">App api_hash</span> (رشته حروف و اعداد) را در فرم اتصال وارد کنید.
          </li>
        </ol>

        <div className="mt-5 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs leading-6 text-slate-600">
          توجه: در صورت فعال بودن فیلترشکن در مرورگر هنگام باز کردن سایت تلگرام، ممکن است ساخت اپلیکیشن نیاز به IP ثابت و بدون تغییر در زمان درخواست داشته باشد. اطلاعات شما صرفاً در حافظه موقت سرور برای برقراری ارتباط MTProto استفاده می‌شود و در هیچ دیتابیسی ذخیره نمی‌گردد.
        </div>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap"
          >
            متوجه شدم
          </button>
        </div>
      </div>
    </div>
  );
}
