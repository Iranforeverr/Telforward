import type {
  AccountProfile,
  ChannelMessagePreview,
  ChannelSummary,
  DeliveryScanState,
  ForwardingJobState,
  ForwardingJobSummary,
  PrivateChatsBatchResponse,
} from '../../shared/types';

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('Content-Type', 'application/json');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `خطای سرور (${res.status})`);
  }
  return data as T;
}

export const telegramApi = {
  sendCode: (payload: { apiId: string; apiHash: string; phoneNumber: string }) =>
    requestJson<{ token: string; stage: 'awaiting_code'; isCodeViaApp: boolean }>(
      '/api/auth/send-code',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  verifyCode: (token: string, code: string) =>
    requestJson<
      | { stage: 'connected'; user: AccountProfile }
      | { stage: 'awaiting_password'; passwordHint: string | null }
    >(
      '/api/auth/verify-code',
      { method: 'POST', body: JSON.stringify({ code }) },
      token
    ),

  verifyPassword: (token: string, password: string) =>
    requestJson<{ stage: 'connected'; user: AccountProfile }>(
      '/api/auth/verify-password',
      { method: 'POST', body: JSON.stringify({ password }) },
      token
    ),

  connectWithSession: (payload: {
    apiId: string;
    apiHash: string;
    sessionString: string;
  }) =>
    requestJson<{ token: string; stage: 'connected'; user: AccountProfile }>(
      '/api/auth/session-connect',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  exportSession: (token: string) =>
    requestJson<{ sessionString: string }>(
      '/api/auth/export-session',
      { method: 'POST' },
      token
    ),

  disconnect: (token: string) =>
    requestJson<{ ok: boolean }>('/api/auth/disconnect', { method: 'POST' }, token),

  getPrivateChats: (token: string, reset = false) =>
    requestJson<PrivateChatsBatchResponse>(
      `/api/dialogs/private${reset ? '?reset=1' : ''}`,
      {},
      token
    ),

  getChannels: (token: string) =>
    requestJson<{ channels: ChannelSummary[] }>('/api/channels', {}, token),

  getChannelMessages: (token: string, channelId: string) =>
    requestJson<{ messages: ChannelMessagePreview[] }>(
      `/api/channels/${encodeURIComponent(channelId)}/messages`,
      {},
      token
    ),

  resolveChannelPost: (
    token: string,
    payload: { linkOrChannel: string; messageId?: number }
  ) =>
    requestJson<{ preview: ChannelMessagePreview }>(
      '/api/channel/preview',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    ),

  startForwarding: (
    token: string,
    payload: {
      sourceKey: string;
      messageIds: number[];
      targetUserIds: string[];
      delaySeconds: number;
      jitterSeconds: number;
      targetDurationHours?: number | null;
      dropAuthor: boolean;
      silent: boolean;
      skipAlreadyDelivered?: boolean;
      postTextSnippet?: string;
      postDate?: number;
    }
  ) =>
    requestJson<{ job: ForwardingJobState }>(
      '/api/forward/start',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    ),

  pauseForwarding: (token: string) =>
    requestJson<{ job: ForwardingJobState }>(
      '/api/forward/pause',
      { method: 'POST' },
      token
    ),

  resumeForwarding: (token: string) =>
    requestJson<{ job: ForwardingJobState }>(
      '/api/forward/resume',
      { method: 'POST' },
      token
    ),

  stopForwarding: (token: string) =>
    requestJson<{ job: ForwardingJobState }>(
      '/api/forward/stop',
      { method: 'POST' },
      token
    ),

  getForwardStatus: (token: string) =>
    requestJson<{ job: ForwardingJobState | null }>('/api/forward/status', {}, token),

  getForwardJobs: (token: string) =>
    requestJson<{ activeJob: ForwardingJobState | null; jobs: ForwardingJobSummary[] }>(
      '/api/forward/jobs',
      {},
      token
    ),

  getForwardJobById: (token: string, jobId: string) =>
    requestJson<{ job: ForwardingJobState }>(
      `/api/forward/jobs/${encodeURIComponent(jobId)}`,
      {},
      token
    ),

  resumeRemainingJob: (
    token: string,
    jobId: string,
    payload: {
      targetDurationHours?: number | null;
      delaySeconds?: number;
      dropAuthor?: boolean;
      silent?: boolean;
      skipAlreadyDelivered?: boolean;
    }
  ) =>
    requestJson<{ job: ForwardingJobState }>(
      `/api/forward/jobs/${encodeURIComponent(jobId)}/resume-remaining`,
      { method: 'POST', body: JSON.stringify(payload) },
      token
    ),

  startDeliveryScan: (
    token: string,
    payload: {
      sourceKey: string;
      messageIds: number[];
      targetUserIds: string[];
      postDate?: number;
      postTextSnippet?: string;
      ignorePostDateShortcut?: boolean;
    }
  ) =>
    requestJson<{ scan: DeliveryScanState }>(
      '/api/forward/scan/start',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    ),

  stopDeliveryScan: (token: string) =>
    requestJson<{ scan: DeliveryScanState }>(
      '/api/forward/scan/stop',
      { method: 'POST' },
      token
    ),

  getDeliveryScanStatus: (token: string) =>
    requestJson<{ scan: DeliveryScanState | null }>(
      '/api/forward/scan/status',
      {},
      token
    ),
};

export function subscribeForwardEvents(
  token: string,
  onState: (job: ForwardingJobState) => void,
  onError?: (err: Error) => void
): () => void {
  const controller = new AbortController();

  (async () => {
    try {
      const response = await fetch('/api/forward/events', {
        headers: {
          Authorization: `Bearer ${token}`,
        },
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        throw new Error('اتصال به جریان گزارش زنده برقرار نشد.');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() || '';
        for (const chunk of events) {
          const line = chunk
            .split('\n')
            .find((l) => l.startsWith('data: '));
          if (line) {
            try {
              const parsed = JSON.parse(line.slice(6)) as ForwardingJobState;
              onState(parsed);
            } catch {
              // ignore malformed frame
            }
          }
        }
      }
    } catch (err) {
      if (!controller.signal.aborted && onError) {
        onError(err instanceof Error ? err : new Error('خطا در دریافت گزارش زنده'));
      }
    }
  })();

  return () => controller.abort();
}

export function subscribeDeliveryScanEvents(
  token: string,
  onState: (scan: DeliveryScanState) => void,
  onError?: (err: Error) => void
): () => void {
  const controller = new AbortController();

  (async () => {
    try {
      const response = await fetch('/api/forward/scan/events', {
        headers: {
          Authorization: `Bearer ${token}`,
        },
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        throw new Error('اتصال به جریان بررسی زنده برقرار نشد.');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() || '';
        for (const chunk of events) {
          const line = chunk
            .split('\n')
            .find((l) => l.startsWith('data: '));
          if (line) {
            try {
              const parsed = JSON.parse(line.slice(6)) as DeliveryScanState;
              onState(parsed);
            } catch {
              // ignore malformed frame
            }
          }
        }
      }
    } catch (err) {
      if (!controller.signal.aborted && onError) {
        onError(err instanceof Error ? err : new Error('خطا در دریافت وضعیت بررسی'));
      }
    }
  })();

  return () => controller.abort();
}
