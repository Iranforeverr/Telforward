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

export function formatPersianDecimal(value: number, maxFractionDigits = 1): string {
  return new Intl.NumberFormat('fa-IR', {
    maximumFractionDigits: maxFractionDigits,
  }).format(value);
}

export function formatPersianDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  if (safe < 60) {
    return `${formatPersianNumber(safe)} ثانیه`;
  }
  const totalMinutes = Math.round(safe / 60);
  if (totalMinutes < 60) {
    return `${formatPersianNumber(totalMinutes)} دقیقه`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (minutes === 0) {
    return `${formatPersianNumber(hours)} ساعت`;
  }
  return `${formatPersianNumber(hours)} ساعت و ${formatPersianNumber(minutes)} دقیقه`;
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
