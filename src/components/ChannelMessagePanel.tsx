import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Link2,
  Loader2,
  MessageSquareText,
  RefreshCw,
} from 'lucide-react';
import type { ChannelMessagePreview, ChannelSummary } from '../../shared/types';
import { telegramApi } from '../lib/api';
import {
  formatPersianDate,
  formatPersianNumber,
  getMediaKindLabel,
} from '../lib/formatters';

interface ChannelMessagePanelProps {
  token: string;
  selectedPost: ChannelMessagePreview | null;
  onSelectPost: (post: ChannelMessagePreview) => void;
  onProceedNext: () => void;
}

type SourceTab = 'link' | 'browse';

export function ChannelMessagePanel({
  token,
  selectedPost,
  onSelectPost,
  onProceedNext,
}: ChannelMessagePanelProps) {
  const [sourceTab, setSourceTab] = useState<SourceTab>('link');
  const [postLink, setPostLink] = useState('');
  const [loadingPost, setLoadingPost] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [channels, setChannels] = useState<ChannelSummary[]>([]);
  const [loadingChannels, setLoadingChannels] = useState(false);
  const [selectedChannelId, setSelectedChannelId] = useState('');
  const [recentMessages, setRecentMessages] = useState<ChannelMessagePreview[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);

  async function loadChannels() {
    setLoadingChannels(true);
    setError(null);
    try {
      const res = await telegramApi.getChannels(token);
      setChannels(res.channels);
      if (res.channels.length > 0 && !selectedChannelId) {
        setSelectedChannelId(res.channels[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در دریافت لیست کانال‌ها');
    } finally {
      setLoadingChannels(false);
    }
  }

  useEffect(() => {
    if (sourceTab === 'browse' && channels.length === 0) {
      loadChannels();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceTab]);

  useEffect(() => {
    if (sourceTab === 'browse' && selectedChannelId) {
      loadChannelMessages(selectedChannelId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedChannelId, sourceTab]);

  async function loadChannelMessages(channelId: string) {
    setLoadingMessages(true);
    setError(null);
    try {
      const res = await telegramApi.getChannelMessages(token, channelId);
      setRecentMessages(res.messages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در دریافت پیام‌های کانال');
    } finally {
      setLoadingMessages(false);
    }
  }

  async function handleFetchByLink(e: React.FormEvent) {
    e.preventDefault();
    if (!postLink.trim()) return;
    setError(null);
    setLoadingPost(true);
    try {
      const res = await telegramApi.resolveChannelPost(token, {
        linkOrChannel: postLink.trim(),
      });
      onSelectPost(res.preview);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در دریافت پیام کانال');
    } finally {
      setLoadingPost(false);
    }
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 md:p-8">
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900">انتخاب پیام کانال مبدأ</h2>
          <p className="mt-1.5 text-sm leading-6 text-slate-600">
            لینک مستقیم پست کانال را وارد کنید یا یکی از پست‌های اخیر کانال‌های عضو شده را انتخاب نمایید.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => {
              setSourceTab('link');
              setError(null);
            }}
            className={`rounded-md px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
              sourceTab === 'link'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            با لینک پست کانال
          </button>
          <button
            type="button"
            onClick={() => {
              setSourceTab('browse');
              setError(null);
            }}
            className={`rounded-md px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
              sourceTab === 'browse'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            انتخاب از کانال‌های من
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          {error}
        </div>
      )}

      {sourceTab === 'link' ? (
        <form onSubmit={handleFetchByLink} className="mt-6 space-y-4">
          <div>
            <label htmlFor="post-link" className="block text-sm font-medium text-slate-800">
              لینک پیام در کانال تلگرام
            </label>
            <div className="mt-2 flex flex-col gap-3 sm:flex-row">
              <div className="relative flex-1">
                <input
                  id="post-link"
                  type="text"
                  required
                  dir="ltr"
                  placeholder="https://t.me/channel_name/1234 یا https://t.me/c/123456789/12"
                  value={postLink}
                  onChange={(e) => setPostLink(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pl-10 pr-3.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0284C7] focus:outline-none focus:ring-2 focus:ring-[#0284C7]/20"
                />
                <Link2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              </div>
              <button
                type="submit"
                disabled={loadingPost}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-[#0284C7] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#0369A1] disabled:opacity-60 whitespace-nowrap"
              >
                {loadingPost && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>دریافت و پیش‌نمایش پیام</span>
              </button>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              برای کپی لینک در تلگرام: روی پست کانال راست‌کلیک (یا لمس) کنید و گزینه Copy Post Link را بزنید. اگر پست کانال خصوصی باشد باید با همین اکانت عضو آن کانال باشید.
            </p>
          </div>
        </form>
      ) : (
        <div className="mt-6 space-y-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label htmlFor="channel-select" className="block text-sm font-medium text-slate-800">
                انتخاب کانال
              </label>
              <select
                id="channel-select"
                value={selectedChannelId}
                onChange={(e) => setSelectedChannelId(e.target.value)}
                disabled={loadingChannels}
                className="mt-2 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0284C7] focus:outline-none focus:ring-2 focus:ring-[#0284C7]/20"
              >
                {channels.length === 0 && (
                  <option value="">
                    {loadingChannels ? 'در حال بارگذاری کانال‌ها...' : 'کانالی یافت نشد'}
                  </option>
                )}
                {channels.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {ch.title} {ch.username ? `(@${ch.username})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={loadChannels}
              disabled={loadingChannels}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-4 w-4 ${loadingChannels ? 'animate-spin' : ''}`} />
              <span>بروزرسانی لیست</span>
            </button>
          </div>

          {loadingMessages ? (
            <div className="space-y-2.5 py-4">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-16 animate-pulse rounded-lg bg-slate-100" />
              ))}
            </div>
          ) : recentMessages.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 py-10 text-center text-sm text-slate-500">
              پستی در این کانال برای نمایش یافت نشد.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 rounded-lg border border-slate-200">
              {recentMessages.map((msg) => {
                const isSelected =
                  selectedPost?.channelId === msg.channelId &&
                  selectedPost?.messageId === msg.messageId;
                return (
                  <button
                    key={`${msg.channelId}-${msg.messageId}`}
                    type="button"
                    onClick={() => onSelectPost(msg)}
                    className={`flex w-full items-start justify-between gap-4 px-4 py-3.5 text-right transition-colors ${
                      isSelected ? 'bg-[#0284C7]/5' : 'bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono tabular-nums text-slate-700">
                          پست #{msg.messageId}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{getMediaKindLabel(msg.mediaKind)}</span>
                        {msg.isAlbum && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>آلبوم {formatPersianNumber(msg.albumMessageIds.length)} فایل</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>{formatPersianDate(msg.date)}</span>
                      </div>
                      <p className="mt-1.5 line-clamp-2 text-sm text-slate-800">
                        {msg.text || `[پیام رسانه‌ای: ${getMediaKindLabel(msg.mediaKind)}]`}
                      </p>
                    </div>
                    <span
                      className={`mt-1 shrink-0 text-xs font-medium whitespace-nowrap ${
                        isSelected ? 'text-[#0284C7]' : 'text-slate-500'
                      }`}
                    >
                      {isSelected ? 'انتخاب شده' : 'انتخاب'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {selectedPost && (
        <div className="mt-8 border-t border-slate-200 pt-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-emerald-700">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>پیام انتخاب‌شده آماده فوروارد</span>
            </div>
            <button
              type="button"
              onClick={onProceedNext}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#0284C7] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#0369A1] whitespace-nowrap"
            >
              <span>ادامه: انتخاب چت‌های شخصی</span>
            </button>
          </div>

          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-semibold text-slate-900">{selectedPost.channelTitle}</span>
              {selectedPost.channelUsername && (
                <>
                  <span aria-hidden="true">·</span>
                  <span dir="ltr" className="font-mono">
                    @{selectedPost.channelUsername}
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">شناسه پیام: {selectedPost.messageId}</span>
              <span aria-hidden="true">·</span>
              <span>{getMediaKindLabel(selectedPost.mediaKind)}</span>
              {selectedPost.isAlbum && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    آلبوم ({formatPersianNumber(selectedPost.albumMessageIds.length)} پیام هم‌گروه)
                  </span>
                </>
              )}
              {selectedPost.views !== null && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {formatPersianNumber(selectedPost.views)} بازدید
                  </span>
                </>
              )}
            </div>

            <div className="mt-3 flex items-start gap-2.5 text-sm leading-7 text-slate-800">
              <MessageSquareText className="mt-1 h-4 w-4 shrink-0 text-slate-400" />
              <p className="whitespace-pre-wrap break-words">
                {selectedPost.text || `[این پیام فقط شامل ${getMediaKindLabel(selectedPost.mediaKind)} است و متن ندارد]`}
              </p>
            </div>

            {selectedPost.noforwards && (
              <div className="mt-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs leading-6 text-amber-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  هشدار: مدیر این کانال قابلیت «ممنوعیت فوروارد و ذخیره محتوا» را فعال کرده است. امکان فوروارد مستقیم پیام‌های این کانال از طریق تلگرام وجود ندارد.
                </span>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
