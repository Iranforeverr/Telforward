import type { MediaKind } from '../../shared/types';

export function formatPersianDate(unixSecondsOrMs: number, isMs = false): string {
  if (!unixSecondsOrMs) return '—';
  const ms = isMs ? unixSecondsOrMs : unixSecondsOrMs * 1000;
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '—';
  }
}

export function formatPersianNumber(value: number): string {
  return new Intl.NumberFormat('fa-IR').format(value);
}

export function getMediaKindLabel(kind: MediaKind): string {
  switch (kind) {
    case 'photo':
      return 'تصویر';
    case 'video':
      return 'ویدیو';
    case 'document':
      return 'فایل / سند';
    case 'audio':
      return 'فایل صوتی';
    case 'voice':
      return 'پیام صوتی (ویس)';
    case 'sticker':
      return 'استیکر';
    case 'poll':
      return 'نظرسنجی';
    case 'webpage':
      return 'پیش‌نمایش لینک';
    case 'other':
      return 'رسانه';
    default:
      return 'متن ساده';
  }
}
