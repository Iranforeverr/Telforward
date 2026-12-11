import crypto from 'crypto';
import type { Response } from 'express';
import telegramPkg from 'telegram';
import type { TelegramClient as TelegramClientType } from 'telegram';
import type { Api as ApiNamespace } from 'telegram';
import type {
  AccountProfile,
  ChannelMessagePreview,
  ChannelSummary,
  DeliveryScanState,
  ForwardingJobState,
  ForwardingJobSummary,
  ForwardingLogEntry,
  MediaKind,
  PrivateChatDialog,
  PrivateChatsBatchResponse,
} from '../shared/types.js';
import { jobStore } from './jobStore.js';

const {
  TelegramClient,
  Api,
  sessions,
  password: passwordUtils,
  extensions,
  helpers,
} = telegramPkg;
const { StringSession } = sessions;
const { Logger } = extensions;

interface CachedDialog {
  entity: ApiNamespace.User;
  inputPeer: ApiNamespace.InputPeerUser;
  summary: PrivateChatDialog;
}

interface CachedChannel {
  entity: ApiNamespace.Channel | ApiNamespace.Chat;
  summary: ChannelSummary;
}

interface DialogScanState {
  folderId: 0 | 1;
  offsetDate: number;
  offsetId: number;
  offsetPeer: ApiNamespace.TypeInputPeer;
  excludePinned: boolean;
  lastCursor: string;
  pagesInFolder: number;
  scannedDialogs: number;
  done: boolean;
}

interface CachedSourceEntity {
  entity: ApiNamespace.TypeEntityLike;
  channelId: string;
  channelTitle: string;
  channelUsername: string | null;
}

interface ForwardingJobConfig {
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

interface DeliveryScanConfig {
  sourceKey: string;
  messageIds: number[];
  targetUserIds: string[];
  postDate?: number;
  postTextSnippet?: string;
  ignorePostDateShortcut?: boolean;
}

interface PostFingerprint {
  channelId: string;
  channelTitle: string;
  messageIds: number[];
  postDate: number;
  textNormalized: string;
  mediaKeys: string[];
  origFwdChannelId: string | null;
  origFwdPostId: number | null;
  origFwdDate: number | null;
}

interface ActiveJobRuntime {
  job: ForwardingJobState;
  client: TelegramClientType;
  abortFlag: boolean;
  paused: boolean;
}

interface ActiveScanRuntime {
  scan: DeliveryScanState;
  client: TelegramClientType;
  abortFlag: boolean;
}

interface SessionContext {
  token: string;
  client: TelegramClientType;
  apiId: number;
  apiHash: string;
  phoneNumber?: string;
  phoneCodeHash?: string;
  isCodeViaApp?: boolean;
  authStage: 'awaiting_code' | 'awaiting_password' | 'connected';
  user?: AccountProfile;
  dialogsCache: Map<string, CachedDialog>;
  dialogScan: DialogScanState | null;
  channelsCache: Map<string, CachedChannel>;
  sourceEntitiesCache: Map<string, CachedSourceEntity>;
  postFingerprintsCache: Map<string, PostFingerprint>;
  lastActivityAt: number;
}

export function normalizeDigits(raw: string): string {
  const persian = '۰۱۲۳۴۵۶۷۸۹';
  const arabic = '٠١٢٣٤٥٦٧٨٩';
  return raw.replace(/[۰-۹٠-٩]/g, (ch) => {
    const pIdx = persian.indexOf(ch);
    if (pIdx !== -1) return String(pIdx);
    const aIdx = arabic.indexOf(ch);
    if (aIdx !== -1) return String(aIdx);
    return ch;
  });
}

function getTelegramErrorCode(err: unknown): string {
  if (!err || typeof err !== 'object') return 'UNKNOWN_ERROR';
  const anyErr = err as { errorMessage?: string; message?: string };
  return anyErr.errorMessage || anyErr.message || 'UNKNOWN_ERROR';
}

export function translateTelegramError(err: unknown): string {
  const code = getTelegramErrorCode(err);

  if (code.includes('PHONE_NUMBER_INVALID')) {
    return 'شماره تلفن وارد شده نامعتبر است. فرمت بین‌المللی مثل 989121234567+ را بررسی کنید.';
  }
  if (code.includes('API_ID_INVALID') || code.includes('API_ID_PUBLISHED_FLOOD')) {
    return 'مقدار API ID یا API Hash معتبر نیست.';
  }
  if (code.includes('PHONE_CODE_INVALID')) {
    return 'کد تایید وارد شده اشتباه است.';
  }
  if (code.includes('PHONE_CODE_EXPIRED')) {
    return 'کد تایید منقضی شده است. لطفاً دوباره کد درخواست کنید.';
  }
  if (code.includes('PASSWORD_HASH_INVALID')) {
    return 'رمز عبور تایید دومرحله‌ای (2FA) اشتباه است.';
  }
  if (code.includes('FLOOD_WAIT_')) {
    const match = code.match(/FLOOD_WAIT_(\d+)/);
    const secs = match ? match[1] : 'چند';
    return `محدودیت موقت تلگرام (FloodWait): لطفاً ${secs} ثانیه صبر کنید.`;
  }
  if (code.includes('USER_IS_BLOCKED')) {
    return 'کاربر اکانت شما را مسدود کرده است.';
  }
  if (code.includes('INPUT_USER_DEACTIVATED')) {
    return 'اکانت این کاربر حذف شده است.';
  }
  if (code.includes('CHAT_FORWARDS_RESTRICTED')) {
    return 'فوروارد از این کانال توسط مدیر کانال محدود شده است (حفاظت محتوا فعال است).';
  }
  if (code.includes('CHANNEL_PRIVATE') || code.includes('CHANNEL_INVALID')) {
    return 'دسترسی به این کانال وجود ندارد یا کانال خصوصی است و عضو آن نیستید.';
  }
  if (code.includes('USERNAME_INVALID') || code.includes('USERNAME_NOT_OCCUPIED')) {
    return 'نام کاربری کانال پیدا نشد.';
  }
  if (code.includes('MESSAGE_ID_INVALID') || code.includes('MSG_ID_INVALID')) {
    return 'پیام با این شناسه در کانال پیدا نشد.';
  }
  if (code.includes('AUTH_KEY_UNREGISTERED') || code.includes('SESSION_REVOKED')) {
    return 'نشست تلگرام منقضی یا لغو شده است. لطفاً دوباره وارد شوید.';
  }
  if (code.includes('PEER_FLOOD')) {
    return 'محدودیت اسپم موقت تلگرام (PeerFlood) برای این اکانت فعال شده است.';
  }
  if (code.includes('USER_PRIVACY_RESTRICTED')) {
    return 'تنظیمات حریم خصوصی این کاربر اجازه دریافت پیام را نمی‌دهد.';
  }
  if (code.includes('YOU_BLOCKED_USER')) {
    return 'شما این کاربر را مسدود کرده‌اید.';
  }
  if (code.includes('FORWARD_TIMEOUT') || code.includes('CONNECT_TIMEOUT') || code.includes('TIMEOUT')) {
    return 'پاسخی از سرور تلگرام دریافت نشد (تایم‌اوت شبکه).';
  }
  return `خطای تلگرام: ${code}`;
}

function withTimeout<T>(promise: Promise<T>, ms: number, timeoutCode: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(timeoutCode));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function normalizeTextForMatch(raw: string): string {
  return normalizeDigits(raw)
    .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

function extractMediaKey(media: unknown): string | null {
  if (!media || typeof media !== 'object') return null;
  const m = media as {
    className?: string;
    photo?: { id?: { toString(): string } };
    document?: { id?: { toString(): string } };
    webpage?: { url?: string };
    poll?: { id?: { toString(): string } };
  };
  if (m.photo?.id !== undefined) return `photo:${m.photo.id.toString()}`;
  if (m.document?.id !== undefined) return `doc:${m.document.id.toString()}`;
  if (m.webpage?.url) return `web:${m.webpage.url}`;
  if (m.poll?.id !== undefined) return `poll:${m.poll.id.toString()}`;
  return null;
}

function buildPostFingerprint(
  channelId: string,
  channelTitle: string,
  msgs: ApiNamespace.Message[]
): PostFingerprint {
  const messageIds: number[] = [];
  const mediaKeysSet = new Set<string>();
  let textRaw = '';
  let postDate = 0;
  let origFwdChannelId: string | null = null;
  let origFwdPostId: number | null = null;
  let origFwdDate: number | null = null;

  for (const m of msgs) {
    if (!m) continue;
    messageIds.push(m.id);
    if (!textRaw && m.message) textRaw = m.message;
    if (typeof m.date === 'number' && m.date > 0) {
      postDate = postDate === 0 ? m.date : Math.min(postDate, m.date);
    }
    const mk = extractMediaKey(m.media);
    if (mk) mediaKeysSet.add(mk);
    if (m.fwdFrom && !origFwdChannelId) {
      const fromId = m.fwdFrom.fromId as { channelId?: { toString(): string } } | undefined;
      if (fromId?.channelId !== undefined) {
        origFwdChannelId = fromId.channelId.toString();
      }
      if (m.fwdFrom.channelPost) {
        origFwdPostId = Number(m.fwdFrom.channelPost);
      }
      if (m.fwdFrom.date) {
        origFwdDate = Number(m.fwdFrom.date);
      }
    }
  }

  return {
    channelId,
    channelTitle,
    messageIds,
    postDate,
    textNormalized: normalizeTextForMatch(textRaw),
    mediaKeys: Array.from(mediaKeysSet),
    origFwdChannelId,
    origFwdPostId,
    origFwdDate,
  };
}

function isPermanentRecipientError(errCode: string): boolean {
  return (
    errCode.includes('USER_IS_BLOCKED') ||
    errCode.includes('INPUT_USER_DEACTIVATED') ||
    errCode.includes('PEER_ID_INVALID') ||
    errCode.includes('USER_ID_INVALID') ||
    errCode.includes('USER_PRIVACY_RESTRICTED') ||
    errCode.includes('CHAT_WRITE_FORBIDDEN') ||
    errCode.includes('CHAT_FORWARDS_RESTRICTED') ||
    errCode.includes('MESSAGE_ID_INVALID') ||
    errCode.includes('MSG_ID_INVALID') ||
    errCode.includes('YOU_BLOCKED_USER') ||
    errCode.includes('PEER_FLOOD') ||
    errCode.includes('AUTH_KEY_UNREGISTERED') ||
    errCode.includes('SESSION_REVOKED')
  );
}

function isJobStatusActive(status: ForwardingJobState['status']): boolean {
  return status === 'running' || status === 'paused' || status === 'flood_wait';
}

function formatUserProfile(me: ApiNamespace.User): AccountProfile {
  const firstName = me.firstName || '';
  const lastName = me.lastName || '';
  const fullName = [firstName, lastName].filter(Boolean).join(' ').trim() || me.username || 'کاربر تلگرام';
  return {
    id: me.id.toString(),
    firstName,
    lastName,
    fullName,
    username: me.username || null,
    phone: me.phone || null,
  };
}

function detectMediaKind(msg: ApiNamespace.Message): MediaKind {
  const media = msg.media;
  if (!media) return 'none';
  if (media instanceof Api.MessageMediaPhoto) return 'photo';
  if (media instanceof Api.MessageMediaWebPage) return 'webpage';
  if (media instanceof Api.MessageMediaPoll) return 'poll';
  if (media instanceof Api.MessageMediaDocument && media.document instanceof Api.Document) {
    const attrs = media.document.attributes || [];
    for (const attr of attrs) {
      if (attr instanceof Api.DocumentAttributeSticker) return 'sticker';
      if (attr instanceof Api.DocumentAttributeVideo) return 'video';
      if (attr instanceof Api.DocumentAttributeAudio) {
        return attr.voice ? 'voice' : 'audio';
      }
    }
    return 'document';
  }
  return 'other';
}

function parseChannelReference(rawLinkOrHandle: string, explicitMsgId?: number): {
  peerRef: string | ApiNamespace.PeerChannel;
  messageId: number;
} {
  const cleaned = normalizeDigits(rawLinkOrHandle.trim());

  // Pattern 1: https://t.me/c/1234567890/456 or t.me/c/1234567890/456
  const privateMatch = cleaned.match(
    /(?:https?:\/\/)?(?:t\.me|telegram\.me)\/c\/(\d+)\/(\d+)/i
  );
  if (privateMatch) {
    const channelNumericId = privateMatch[1];
    const msgId = Number(privateMatch[2]);
    // In GramJS, private channel peer ID is `-100${channelNumericId}`
    return {
      peerRef: `-100${channelNumericId}`,
      messageId: msgId,
    };
  }

  // Pattern 2: https://t.me/channel_username/456 (with optional query params)
  const publicMatch = cleaned.match(
    /(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([a-zA-Z0-9_]{3,})\/(\d+)/i
  );
  if (publicMatch) {
    return {
      peerRef: publicMatch[1],
      messageId: Number(publicMatch[2]),
    };
  }

  // Pattern 3: @username or numeric channel id paired with explicit messageId
  if (explicitMsgId && Number.isInteger(explicitMsgId) && explicitMsgId > 0) {
    const handle = cleaned.replace(/^@/, '');
    return {
      peerRef: handle,
      messageId: explicitMsgId,
    };
  }

  throw new Error(
    'لینک پیام کانال معتبر نیست. فرمت صحیح: https://t.me/channel_name/123 یا انتخاب از لیست کانال‌ها'
  );
}

class TelegramManager {
  private sessions = new Map<string, SessionContext>();
  private activeJobsByAccount = new Map<string, ActiveJobRuntime>();
  private sseListenersByAccount = new Map<string, Set<Response>>();
  private activeScansByAccount = new Map<string, ActiveScanRuntime>();
  private scanSseListenersByAccount = new Map<string, Set<Response>>();
  private latestClientByAccount = new Map<string, TelegramClientType>();

  constructor() {
    // Cleanup idle sessions older than 6 hours with no running job using that client
    const timer = setInterval(() => {
      const now = Date.now();
      for (const [token, ctx] of this.sessions.entries()) {
        const accountId = ctx.user?.id;
        const activeRuntime = accountId ? this.activeJobsByAccount.get(accountId) : undefined;
        const clientBusy =
          Boolean(activeRuntime) &&
          isJobStatusActive(activeRuntime!.job.status) &&
          activeRuntime!.client === ctx.client;
        if (!clientBusy && now - ctx.lastActivityAt > 6 * 60 * 60 * 1000) {
          this.disconnect(token).catch(() => {});
        }
      }
    }, 15 * 60 * 1000);
    timer.unref();
  }

  private getSession(token: string): SessionContext {
    const ctx = this.sessions.get(token);
    if (!ctx) {
      throw new Error('نشست یافت نشد یا منقضی شده است. لطفاً دوباره متصل شوید.');
    }
    ctx.lastActivityAt = Date.now();
    return ctx;
  }

  private requireConnected(token: string): SessionContext {
    const ctx = this.getSession(token);
    if (ctx.authStage !== 'connected') {
      throw new Error('احراز هویت اکانت تلگرام هنوز تکمیل نشده است.');
    }
    return ctx;
  }

  private async ensureClientConnected(ctx: SessionContext): Promise<void> {
    if (!ctx.client.connected) {
      await ctx.client.connect();
    }
  }

  private peerToKey(peer: unknown): string {
    if (!peer || typeof peer !== 'object') return '';
    const p = peer as {
      userId?: { toString(): string };
      channelId?: { toString(): string };
      chatId?: { toString(): string };
    };
    if (p.userId !== undefined) return `u:${p.userId.toString()}`;
    if (p.channelId !== undefined) return `c:${p.channelId.toString()}`;
    if (p.chatId !== undefined) return `g:${p.chatId.toString()}`;
    return '';
  }

  private createClient(sessionStr: string, apiId: number, apiHash: string): TelegramClientType {
    const silentLogger = new Logger('warn' as any);
    return new TelegramClient(new StringSession(sessionStr), apiId, apiHash, {
      connectionRetries: 5,
      baseLogger: silentLogger,
    });
  }

  private validateApiCreds(apiIdRaw: unknown, apiHashRaw: unknown): { apiId: number; apiHash: string } {
    const normalizedId = normalizeDigits(String(apiIdRaw ?? '').trim());
    const apiId = Number(normalizedId);
    if (!Number.isInteger(apiId) || apiId <= 0) {
      throw new Error('مقدار API ID باید یک عدد صحیح مثبت باشد.');
    }
    const apiHash = String(apiHashRaw ?? '').trim();
    if (!/^[a-fA-F0-9]{16,64}$/.test(apiHash)) {
      throw new Error('مقدار API Hash معتبر نیست (باید رشته هگزادسیمال دریافتی از my.telegram.org باشد).');
    }
    return { apiId, apiHash };
  }

  async sendCode(params: {
    apiId: unknown;
    apiHash: unknown;
    phoneNumber: string;
  }): Promise<{ token: string; stage: 'awaiting_code'; isCodeViaApp: boolean }> {
    const { apiId, apiHash } = this.validateApiCreds(params.apiId, params.apiHash);
    const cleanedPhone = normalizeDigits(String(params.phoneNumber ?? '').trim()).replace(/[\s()-]/g, '');
    if (!/^\+?\d{7,18}$/.test(cleanedPhone)) {
      throw new Error('شماره تلفن وارد شده معتبر نیست. مثال: 989123456789+');
    }
    const phoneWithPlus = cleanedPhone.startsWith('+') ? cleanedPhone : `+${cleanedPhone}`;

    const client = this.createClient('', apiId, apiHash);
    try {
      await client.connect();
      const result = await client.sendCode({ apiId, apiHash }, phoneWithPlus);
      const token = crypto.randomBytes(32).toString('hex');
      this.sessions.set(token, {
        token,
        client,
        apiId,
        apiHash,
        phoneNumber: phoneWithPlus,
        phoneCodeHash: result.phoneCodeHash,
        isCodeViaApp: result.isCodeViaApp,
        authStage: 'awaiting_code',
        dialogsCache: new Map(),
        dialogScan: null,
        channelsCache: new Map(),
        sourceEntitiesCache: new Map(),
        postFingerprintsCache: new Map(),
        lastActivityAt: Date.now(),
      });
      return {
        token,
        stage: 'awaiting_code',
        isCodeViaApp: result.isCodeViaApp,
      };
    } catch (err) {
      await client.disconnect().catch(() => {});
      throw new Error(translateTelegramError(err));
    }
  }

  async verifyCode(
    token: string,
    rawCode: string
  ): Promise<
    | { stage: 'connected'; user: AccountProfile }
    | { stage: 'awaiting_password'; passwordHint: string | null }
  > {
    const ctx = this.getSession(token);
    if (ctx.authStage !== 'awaiting_code' || !ctx.phoneNumber || !ctx.phoneCodeHash) {
      throw new Error('درخواست کد تایید فعال نیست.');
    }
    const code = normalizeDigits(String(rawCode ?? '').trim()).replace(/[\s-]/g, '');
    if (!/^\d{4,8}$/.test(code)) {
      throw new Error('کد تایید باید بین ۴ تا ۸ رقم باشد.');
    }

    try {
      const signInResult = await ctx.client.invoke(
        new Api.auth.SignIn({
          phoneNumber: ctx.phoneNumber,
          phoneCodeHash: ctx.phoneCodeHash,
          phoneCode: code,
        })
      );

      if (signInResult instanceof Api.auth.AuthorizationSignUpRequired) {
        throw new Error('این شماره تلفن هنوز در تلگرام ثبت‌نام نشده است.');
      }

      const me = (await ctx.client.getMe()) as ApiNamespace.User;
      ctx.user = formatUserProfile(me);
      ctx.authStage = 'connected';
      this.latestClientByAccount.set(ctx.user.id, ctx.client);
      return { stage: 'connected', user: ctx.user };
    } catch (err) {
      const errCode = getTelegramErrorCode(err);
      if (errCode.includes('SESSION_PASSWORD_NEEDED')) {
        ctx.authStage = 'awaiting_password';
        let passwordHint: string | null = null;
        try {
          const pwdInfo = await ctx.client.invoke(new Api.account.GetPassword());
          passwordHint = pwdInfo.hint || null;
        } catch {
          passwordHint = null;
        }
        return { stage: 'awaiting_password', passwordHint };
      }
      throw new Error(translateTelegramError(err));
    }
  }

  async verifyPassword(
    token: string,
    password: string
  ): Promise<{ stage: 'connected'; user: AccountProfile }> {
    const ctx = this.getSession(token);
    if (ctx.authStage !== 'awaiting_password') {
      throw new Error('اکانت در وضعیت انتظار برای رمز دومرحله‌ای نیست.');
    }
    if (!password || typeof password !== 'string') {
      throw new Error('لطفاً رمز عبور تایید دومرحله‌ای را وارد کنید.');
    }

    try {
      const srp = await ctx.client.invoke(new Api.account.GetPassword());
      const check = await passwordUtils.computeCheck(srp, password);
      await ctx.client.invoke(
        new Api.auth.CheckPassword({
          password: check,
        })
      );
      const me = (await ctx.client.getMe()) as ApiNamespace.User;
      ctx.user = formatUserProfile(me);
      ctx.authStage = 'connected';
      this.latestClientByAccount.set(ctx.user.id, ctx.client);
      return { stage: 'connected', user: ctx.user };
    } catch (err) {
      throw new Error(translateTelegramError(err));
    }
  }

  async connectWithSession(params: {
    apiId: unknown;
    apiHash: unknown;
    sessionString: string;
  }): Promise<{ token: string; stage: 'connected'; user: AccountProfile }> {
    const { apiId, apiHash } = this.validateApiCreds(params.apiId, params.apiHash);
    const sessionStr = String(params.sessionString ?? '').trim();
    if (sessionStr.length < 20) {
      throw new Error('رشته سشن (StringSession) وارد شده نامعتبر است.');
    }

    const client = this.createClient(sessionStr, apiId, apiHash);
    try {
      await client.connect();
      const authorized = await client.checkAuthorization();
      if (!authorized) {
        throw new Error('AUTH_KEY_UNREGISTERED');
      }
      const me = (await client.getMe()) as ApiNamespace.User;
      const user = formatUserProfile(me);
      const token = crypto.randomBytes(32).toString('hex');
      this.sessions.set(token, {
        token,
        client,
        apiId,
        apiHash,
        authStage: 'connected',
        user,
        dialogsCache: new Map(),
        dialogScan: null,
        channelsCache: new Map(),
        sourceEntitiesCache: new Map(),
        postFingerprintsCache: new Map(),
        lastActivityAt: Date.now(),
      });
      this.latestClientByAccount.set(user.id, client);
      return { token, stage: 'connected', user };
    } catch (err) {
      await client.disconnect().catch(() => {});
      throw new Error(translateTelegramError(err));
    }
  }

  getStatus(token: string): { stage: string; user: AccountProfile | null } {
    const ctx = this.getSession(token);
    return {
      stage: ctx.authStage,
      user: ctx.user || null,
    };
  }

  exportSessionString(token: string): string {
    const ctx = this.requireConnected(token);
    return (ctx.client.session as unknown as { save: () => string }).save();
  }

  async disconnect(token: string): Promise<void> {
    const ctx = this.sessions.get(token);
    if (!ctx) return;
    this.sessions.delete(token);

    const accountId = ctx.user?.id;
    const activeRuntime = accountId ? this.activeJobsByAccount.get(accountId) : undefined;
    const isClientRunningJob =
      Boolean(activeRuntime) &&
      isJobStatusActive(activeRuntime!.job.status) &&
      activeRuntime!.client === ctx.client;

    if (accountId && this.latestClientByAccount.get(accountId) === ctx.client) {
      this.latestClientByAccount.delete(accountId);
    }

    // Do NOT kill an actively running background job when the user disconnects a browser tab/session
    if (!isClientRunningJob) {
      await ctx.client.disconnect().catch(() => {});
    }
  }

  private createInitialScanState(): DialogScanState {
    return {
      folderId: 0,
      offsetDate: 0,
      offsetId: 0,
      offsetPeer: new Api.InputPeerEmpty(),
      excludePinned: false,
      lastCursor: '',
      pagesInFolder: 0,
      scannedDialogs: 0,
      done: false,
    };
  }

  async getPrivateChatsBatch(
    token: string,
    reset = false
  ): Promise<PrivateChatsBatchResponse> {
    const ctx = this.requireConnected(token);
    await this.ensureClientConnected(ctx);

    if (reset || !ctx.dialogScan) {
      ctx.dialogsCache.clear();
      ctx.dialogScan = this.createInitialScanState();
    }

    const scan = ctx.dialogScan;
    const MAX_PAGES_PER_BATCH = 3;
    const MAX_PAGES_PER_FOLDER = 60;
    let pagesFetchedThisBatch = 0;

    try {
      while (!scan.done && pagesFetchedThisBatch < MAX_PAGES_PER_BATCH) {
        let res: ApiNamespace.messages.TypeDialogs;
        try {
          res = await ctx.client.invoke(
            new Api.messages.GetDialogs({
              offsetDate: scan.offsetDate,
              offsetId: scan.offsetId,
              offsetPeer: scan.offsetPeer,
              limit: 100,
              hash: helpers.returnBigInt(0),
              excludePinned: scan.excludePinned,
              folderId: scan.folderId,
            })
          );
        } catch (err) {
          const errCode = getTelegramErrorCode(err);
          const floodMatch = errCode.match(/FLOOD_WAIT_(\d+)/);
          const waitSecs =
            (err as { seconds?: number })?.seconds ||
            (floodMatch ? Number(floodMatch[1]) : 0);
          if (waitSecs > 0 && waitSecs <= 5) {
            await new Promise((r) => setTimeout(r, (waitSecs + 1) * 1000));
            continue;
          }
          // If archived folder fails or we already collected chats, finish gracefully
          if (scan.folderId === 1 || ctx.dialogsCache.size > 0) {
            scan.done = true;
            break;
          }
          throw err;
        }

        pagesFetchedThisBatch++;
        scan.pagesInFolder++;

        const moveToNextFolderOrFinish = () => {
          if (scan.folderId === 0) {
            scan.folderId = 1;
            scan.offsetDate = 0;
            scan.offsetId = 0;
            scan.offsetPeer = new Api.InputPeerEmpty();
            scan.excludePinned = false;
            scan.lastCursor = '';
            scan.pagesInFolder = 0;
          } else {
            scan.done = true;
          }
        };

        if (res instanceof Api.messages.DialogsNotModified) {
          moveToNextFolderOrFinish();
          continue;
        }

        const rawDialogs = 'dialogs' in res && Array.isArray(res.dialogs) ? res.dialogs : [];
        const rawUsers = 'users' in res && Array.isArray(res.users) ? res.users : [];
        const rawChats = 'chats' in res && Array.isArray(res.chats) ? res.chats : [];
        const rawMessages = 'messages' in res && Array.isArray(res.messages) ? res.messages : [];

        if (rawDialogs.length === 0) {
          moveToNextFolderOrFinish();
          continue;
        }

        const usersMap = new Map<string, ApiNamespace.User>();
        for (const u of rawUsers) {
          if (u instanceof Api.User || (u as { className?: string })?.className === 'User') {
            const userObj = u as ApiNamespace.User;
            usersMap.set(userObj.id.toString(), userObj);
          }
        }

        const channelsMap = new Map<string, ApiNamespace.Channel | ApiNamespace.Chat>();
        for (const c of rawChats) {
          const cls = (c as { className?: string })?.className;
          if (
            c instanceof Api.Channel ||
            c instanceof Api.Chat ||
            cls === 'Channel' ||
            cls === 'Chat'
          ) {
            const chatObj = c as ApiNamespace.Channel | ApiNamespace.Chat;
            channelsMap.set(chatObj.id.toString(), chatObj);
          }
        }

        const messagesMap = new Map<string, ApiNamespace.Message>();
        for (const m of rawMessages) {
          if (!m || typeof m !== 'object' || !('id' in m)) continue;
          const msgObj = m as ApiNamespace.Message;
          const pKey = this.peerToKey(msgObj.peerId);
          if (pKey) {
            messagesMap.set(`${pKey}:${msgObj.id}`, msgObj);
          }
          messagesMap.set(`id:${msgObj.id}`, msgObj);
        }

        let lastDialogPeer: ApiNamespace.TypeInputPeer | null = null;
        let lastDialogTopMsgId = 0;
        let lastDialogDate = 0;

        for (const d of rawDialogs) {
          if (
            !d ||
            d instanceof Api.DialogFolder ||
            (d as { className?: string })?.className === 'DialogFolder'
          ) {
            continue;
          }
          if (!('peer' in d) || !d.peer) continue;

          scan.scannedDialogs++;
          const dialogPeer = d.peer;
          const topMsgId = d.topMessage || 0;
          const pKey = this.peerToKey(dialogPeer);
          const topMsg =
            (pKey ? messagesMap.get(`${pKey}:${topMsgId}`) : undefined) ||
            messagesMap.get(`id:${topMsgId}`);
          const msgDate = topMsg && typeof topMsg.date === 'number' ? topMsg.date : 0;

          try {
            if (
              dialogPeer instanceof Api.PeerUser ||
              (dialogPeer as { className?: string }).className === 'PeerUser'
            ) {
              const u = usersMap.get((dialogPeer as ApiNamespace.PeerUser).userId.toString());
              if (u) {
                lastDialogPeer = new Api.InputPeerUser({
                  userId: u.id,
                  accessHash: u.accessHash ?? helpers.returnBigInt(0),
                });
              }
            } else if (
              dialogPeer instanceof Api.PeerChannel ||
              (dialogPeer as { className?: string }).className === 'PeerChannel'
            ) {
              const ch = channelsMap.get((dialogPeer as ApiNamespace.PeerChannel).channelId.toString());
              if (ch && (ch instanceof Api.Channel || (ch as { className?: string }).className === 'Channel')) {
                const chObj = ch as ApiNamespace.Channel;
                lastDialogPeer = new Api.InputPeerChannel({
                  channelId: chObj.id,
                  accessHash: chObj.accessHash ?? helpers.returnBigInt(0),
                });
              }
            } else if (
              dialogPeer instanceof Api.PeerChat ||
              (dialogPeer as { className?: string }).className === 'PeerChat'
            ) {
              lastDialogPeer = new Api.InputPeerChat({
                chatId: (dialogPeer as ApiNamespace.PeerChat).chatId,
              });
            }
          } catch {
            // ignore cursor cast errors
          }
          if (topMsgId > 0) lastDialogTopMsgId = topMsgId;
          if (msgDate > 0) lastDialogDate = msgDate;

          // Collect 1-on-1 private chats
          if (
            dialogPeer instanceof Api.PeerUser ||
            (dialogPeer as { className?: string }).className === 'PeerUser'
          ) {
            const userIdStr = (dialogPeer as ApiNamespace.PeerUser).userId.toString();
            const user = usersMap.get(userIdStr);
            if (!user) continue;

            // Skip Saved Messages (self) and Telegram Service Notifications (777000 / support)
            if (user.self || user.support || userIdStr === '777000') {
              continue;
            }

            if (!ctx.dialogsCache.has(userIdStr)) {
              const fullName =
                [user.firstName, user.lastName].filter(Boolean).join(' ').trim() ||
                (user.deleted ? 'اکانت حذف‌شده' : user.username || `کاربر ${userIdStr}`);

              const summary: PrivateChatDialog = {
                id: userIdStr,
                fullName,
                username: user.username || null,
                phone: user.phone || null,
                isBot: Boolean(user.bot),
                isDeleted: Boolean(user.deleted),
                isContact: Boolean(user.contact),
                isMutualContact: Boolean(user.mutualContact),
                isArchived: scan.folderId === 1 || d.folderId === 1,
                lastMessageDate: msgDate,
                lastMessagePreview: topMsg?.message
                  ? topMsg.message.slice(0, 80)
                  : topMsg?.media
                    ? '[رسانه]'
                    : '',
              };

              const inputPeer = new Api.InputPeerUser({
                userId: user.id,
                accessHash: user.accessHash ?? helpers.returnBigInt(0),
              });

              ctx.dialogsCache.set(userIdStr, { entity: user, inputPeer, summary });
            }
          } else if (
            dialogPeer instanceof Api.PeerChannel ||
            (dialogPeer as { className?: string }).className === 'PeerChannel'
          ) {
            const chIdRaw = (dialogPeer as ApiNamespace.PeerChannel).channelId.toString();
            const ch = channelsMap.get(chIdRaw);
            if (
              ch &&
              (ch instanceof Api.Channel || (ch as { className?: string }).className === 'Channel') &&
              !(ch as ApiNamespace.Channel).megagroup
            ) {
              const chObj = ch as ApiNamespace.Channel;
              const idStr = `-100${chObj.id.toString()}`;
              if (!ctx.channelsCache.has(idStr)) {
                ctx.channelsCache.set(idStr, {
                  entity: chObj,
                  summary: {
                    id: idStr,
                    title: chObj.title || 'کانال بدون نام',
                    username: chObj.username || null,
                    participantsCount: chObj.participantsCount ?? null,
                  },
                });
              }
            }
          }
        }

        const isSlice =
          res instanceof Api.messages.DialogsSlice ||
          (res as { className?: string })?.className === 'messages.DialogsSlice';
        const nextCursor = `${lastDialogDate}:${lastDialogTopMsgId}`;

        if (
          !isSlice ||
          !lastDialogPeer ||
          lastDialogDate === 0 ||
          nextCursor === scan.lastCursor ||
          scan.pagesInFolder >= MAX_PAGES_PER_FOLDER
        ) {
          moveToNextFolderOrFinish();
        } else {
          scan.lastCursor = nextCursor;
          scan.offsetDate = lastDialogDate;
          scan.offsetId = lastDialogTopMsgId;
          scan.offsetPeer = lastDialogPeer;
          scan.excludePinned = true;
        }
      }

      const chats = Array.from(ctx.dialogsCache.values())
        .map((c) => c.summary)
        .sort((a, b) => b.lastMessageDate - a.lastMessageDate);

      return {
        chats,
        hasMore: !scan.done,
        scannedDialogs: scan.scannedDialogs,
        phase: scan.done ? 'done' : scan.folderId === 0 ? 'main' : 'archived',
      };
    } catch (err) {
      console.error('[TelegramManager] getPrivateChatsBatch error:', err);
      throw new Error(translateTelegramError(err));
    }
  }

  async getChannels(token: string): Promise<ChannelSummary[]> {
    const ctx = this.requireConnected(token);
    if (ctx.channelsCache.size === 0) {
      await this.getPrivateChatsBatch(token, false);
    }
    return Array.from(ctx.channelsCache.values()).map((c) => c.summary);
  }

  async getChannelRecentMessages(
    token: string,
    channelId: string
  ): Promise<ChannelMessagePreview[]> {
    const ctx = this.requireConnected(token);
    try {
      const cached = ctx.channelsCache.get(channelId);
      const entity = cached
        ? cached.entity
        : await ctx.client.getEntity(channelId);

      const channelTitle =
        cached?.summary.title ||
        (entity instanceof Api.Channel ? entity.title : 'کانال');
      const channelUsername =
        cached?.summary.username ||
        (entity instanceof Api.Channel ? entity.username || null : null);
      const noforwards =
        entity instanceof Api.Channel ? Boolean(entity.noforwards) : false;

      const messages = await ctx.client.getMessages(entity, { limit: 15 });
      const seenGroups = new Set<string>();
      const previews: ChannelMessagePreview[] = [];

      const sourceKey = `ch_${channelId}`;
      ctx.sourceEntitiesCache.set(sourceKey, {
        entity,
        channelId,
        channelTitle,
        channelUsername,
      });

      for (const msg of messages) {
        if (!msg || !(msg instanceof Api.Message)) continue;
        // Skip service messages
        if (!msg.message && !msg.media) continue;

        const groupId = msg.groupedId ? msg.groupedId.toString() : null;
        if (groupId) {
          if (seenGroups.has(groupId)) continue;
          seenGroups.add(groupId);
          const groupMsgObjects = messages.filter(
            (m): m is ApiNamespace.Message =>
              m instanceof Api.Message && m.groupedId?.toString() === groupId
          );
          const groupMsgs = groupMsgObjects
            .map((m) => m.id)
            .sort((a, b) => a - b);

          const fp = buildPostFingerprint(channelId, channelTitle, groupMsgObjects);
          for (const gid of groupMsgs) {
            ctx.postFingerprintsCache.set(`${channelId}:${gid}`, fp);
          }

          previews.push({
            sourceKey,
            channelId,
            channelTitle,
            channelUsername,
            messageId: msg.id,
            albumMessageIds: groupMsgs.length > 0 ? groupMsgs : [msg.id],
            isAlbum: groupMsgs.length > 1,
            text:
              groupMsgObjects.find((m) => Boolean(m.message))?.message ||
              msg.message ||
              '',
            mediaKind: detectMediaKind(msg),
            date: msg.date,
            views: msg.views ?? null,
            noforwards,
          });
        } else {
          const fp = buildPostFingerprint(channelId, channelTitle, [msg]);
          ctx.postFingerprintsCache.set(`${channelId}:${msg.id}`, fp);

          previews.push({
            sourceKey,
            channelId,
            channelTitle,
            channelUsername,
            messageId: msg.id,
            albumMessageIds: [msg.id],
            isAlbum: false,
            text: msg.message || '',
            mediaKind: detectMediaKind(msg),
            date: msg.date,
            views: msg.views ?? null,
            noforwards,
          });
        }
      }

      return previews;
    } catch (err) {
      throw new Error(translateTelegramError(err));
    }
  }

  async resolveChannelPost(
    token: string,
    linkOrChannel: string,
    explicitMessageId?: number
  ): Promise<ChannelMessagePreview> {
    const ctx = this.requireConnected(token);
    const { peerRef, messageId } = parseChannelReference(linkOrChannel, explicitMessageId);

    try {
      const entity = await ctx.client.getEntity(peerRef);
      const isChannel =
        entity instanceof Api.Channel || entity instanceof Api.Chat;
      if (!isChannel) {
        throw new Error('لینک وارد شده مربوط به یک کانال نیست.');
      }

      const channelTitle = entity.title || 'کانال';
      const channelUsername =
        entity instanceof Api.Channel ? entity.username || null : null;
      const channelId =
        entity instanceof Api.Channel
          ? `-100${entity.id.toString()}`
          : `-${entity.id.toString()}`;
      const noforwards =
        entity instanceof Api.Channel ? Boolean(entity.noforwards) : false;

      const result = await ctx.client.getMessages(entity, { ids: [messageId] });
      const msg = result[0];
      if (!msg || !(msg instanceof Api.Message)) {
        throw new Error('MESSAGE_ID_INVALID');
      }

      let albumMessageIds = [msg.id];
      let text = msg.message || '';
      let postMsgObjects: ApiNamespace.Message[] = [msg];

      if (msg.groupedId) {
        const targetGroup = msg.groupedId.toString();
        const nearbyIds: number[] = [];
        for (let offset = -9; offset <= 9; offset++) {
          const candidateId = msg.id + offset;
          if (candidateId > 0) nearbyIds.push(candidateId);
        }
        const nearby = await ctx.client.getMessages(entity, { ids: nearbyIds });
        const matched = nearby.filter(
          (m): m is ApiNamespace.Message =>
            Boolean(m) &&
            m instanceof Api.Message &&
            m.groupedId?.toString() === targetGroup
        );
        if (matched.length > 0) {
          postMsgObjects = matched;
          albumMessageIds = matched.map((m) => m.id).sort((a, b) => a - b);
          if (!text) {
            text = matched.find((m) => Boolean(m.message))?.message || '';
          }
        }
      }

      const fp = buildPostFingerprint(channelId, channelTitle, postMsgObjects);
      for (const id of albumMessageIds) {
        ctx.postFingerprintsCache.set(`${channelId}:${id}`, fp);
      }

      const sourceKey = `ch_${channelId}`;
      ctx.sourceEntitiesCache.set(sourceKey, {
        entity,
        channelId,
        channelTitle,
        channelUsername,
      });

      return {
        sourceKey,
        channelId,
        channelTitle,
        channelUsername,
        messageId: msg.id,
        albumMessageIds,
        isAlbum: albumMessageIds.length > 1,
        text,
        mediaKind: detectMediaKind(msg),
        date: msg.date,
        views: msg.views ?? null,
        noforwards,
      };
    } catch (err) {
      throw new Error(translateTelegramError(err));
    }
  }

  private broadcastJobState(accountId: string, job: ForwardingJobState, persistImmediate = false) {
    jobStore.upsertJob(job, persistImmediate);
    const listeners = this.sseListenersByAccount.get(accountId);
    if (!listeners || listeners.size === 0) return;
    const payload = `data: ${JSON.stringify(job)}\n\n`;
    for (const res of listeners) {
      try {
        res.write(payload);
      } catch {
        listeners.delete(res);
      }
    }
  }

  attachSseListener(token: string, res: Response) {
    const ctx = this.requireConnected(token);
    const accountId = ctx.user!.id;
    let listeners = this.sseListenersByAccount.get(accountId);
    if (!listeners) {
      listeners = new Set();
      this.sseListenersByAccount.set(accountId, listeners);
    }
    listeners.add(res);

    const active = this.activeJobsByAccount.get(accountId);
    if (active) {
      try {
        res.write(`data: ${JSON.stringify(active.job)}\n\n`);
      } catch {
        listeners.delete(res);
      }
    }
    res.on('close', () => {
      listeners?.delete(res);
    });
  }

  getJobState(token: string): ForwardingJobState | null {
    const ctx = this.requireConnected(token);
    const accountId = ctx.user!.id;
    const active = this.activeJobsByAccount.get(accountId);
    if (active) return active.job;
    const history = jobStore.getJobsForAccount(accountId);
    return history[0] || null;
  }

  getJobHistory(token: string): {
    activeJob: ForwardingJobState | null;
    jobs: ForwardingJobSummary[];
  } {
    const ctx = this.requireConnected(token);
    const accountId = ctx.user!.id;
    const activeRuntime = this.activeJobsByAccount.get(accountId);
    const activeJob =
      activeRuntime && isJobStatusActive(activeRuntime.job.status)
        ? activeRuntime.job
        : null;
    const jobs = jobStore.getJobsForAccount(accountId).map((j) => jobStore.toSummary(j));
    return { activeJob, jobs };
  }

  getJobById(token: string, jobId: string): ForwardingJobState {
    const ctx = this.requireConnected(token);
    const accountId = ctx.user!.id;
    const activeRuntime = this.activeJobsByAccount.get(accountId);
    if (activeRuntime && activeRuntime.job.id === jobId) {
      return activeRuntime.job;
    }
    const stored = jobStore.getJobById(accountId, jobId);
    if (!stored) {
      throw new Error('گزارش عملیات مورد نظر یافت نشد.');
    }
    return stored;
  }

  pauseJob(token: string): ForwardingJobState {
    const ctx = this.requireConnected(token);
    const accountId = ctx.user!.id;
    const runtime = this.activeJobsByAccount.get(accountId);
    if (!runtime || (runtime.job.status !== 'running' && runtime.job.status !== 'flood_wait')) {
      throw new Error('عملیات فعالی برای توقف موقت وجود ندارد.');
    }
    runtime.paused = true;
    runtime.job.status = 'paused';
    this.broadcastJobState(accountId, runtime.job, true);
    return runtime.job;
  }

  resumeJob(token: string): ForwardingJobState {
    const ctx = this.requireConnected(token);
    const accountId = ctx.user!.id;
    const runtime = this.activeJobsByAccount.get(accountId);
    if (!runtime || runtime.job.status !== 'paused') {
      throw new Error('عملیات در حالت توقف موقت نیست.');
    }
    runtime.paused = false;
    runtime.job.status = 'running';
    this.broadcastJobState(accountId, runtime.job, true);
    return runtime.job;
  }

  stopJob(token: string): ForwardingJobState {
    const ctx = this.requireConnected(token);
    const accountId = ctx.user!.id;
    const runtime = this.activeJobsByAccount.get(accountId);
    if (!runtime || !isJobStatusActive(runtime.job.status)) {
      throw new Error('عملیات فعالی وجود ندارد.');
    }
    runtime.abortFlag = true;
    runtime.paused = false;
    runtime.job.status = 'stopped';
    runtime.job.finishedAt = Date.now();
    this.broadcastJobState(accountId, runtime.job, true);
    return runtime.job;
  }

  private async interruptibleSleep(
    runtime: ActiveJobRuntime,
    ms: number,
    respectPause = false
  ): Promise<boolean> {
    const step = 250;
    let elapsed = 0;
    while (elapsed < ms) {
      if (runtime.abortFlag) return false;
      if (respectPause && runtime.paused) {
        await new Promise((r) => setTimeout(r, step));
        continue;
      }
      await new Promise((r) => setTimeout(r, Math.min(step, ms - elapsed)));
      elapsed += step;
    }
    return !runtime.abortFlag;
  }

  private async waitWhilePaused(runtime: ActiveJobRuntime): Promise<boolean> {
    while (runtime.paused && !runtime.abortFlag) {
      await new Promise((r) => setTimeout(r, 250));
    }
    return !runtime.abortFlag;
  }

  private async ensureRuntimeConnected(
    accountId: string,
    runtime: ActiveJobRuntime
  ): Promise<void> {
    if (runtime.client.connected) return;
    try {
      await withTimeout(runtime.client.connect(), 20000, 'CONNECT_TIMEOUT');
      return;
    } catch {
      const fresher = this.latestClientByAccount.get(accountId);
      if (fresher && fresher !== runtime.client) {
        if (!fresher.connected) {
          await withTimeout(fresher.connect(), 20000, 'CONNECT_TIMEOUT').catch(() => {});
        }
        if (fresher.connected) {
          runtime.client = fresher;
          return;
        }
      }
      await this.interruptibleSleep(runtime, 6000);
      if (!runtime.abortFlag) {
        await withTimeout(runtime.client.connect(), 20000, 'CONNECT_TIMEOUT');
      }
    }
  }

  private async resolvePostFingerprint(
    ctx: SessionContext,
    sourceInfo: CachedSourceEntity,
    messageIds: number[],
    fallbackSnippet: string,
    fallbackPostDate: number
  ): Promise<PostFingerprint> {
    for (const id of messageIds) {
      const cached = ctx.postFingerprintsCache.get(`${sourceInfo.channelId}:${id}`);
      if (cached) return cached;
    }
    try {
      const fetched = await withTimeout(
        ctx.client.getMessages(sourceInfo.entity, { ids: messageIds }),
        15000,
        'HISTORY_TIMEOUT'
      );
      const valid = fetched.filter(
        (m): m is ApiNamespace.Message =>
          Boolean(m) &&
          (m instanceof Api.Message || (m as { className?: string })?.className === 'Message')
      );
      if (valid.length > 0) {
        const fp = buildPostFingerprint(sourceInfo.channelId, sourceInfo.channelTitle, valid);
        for (const id of messageIds) {
          ctx.postFingerprintsCache.set(`${sourceInfo.channelId}:${id}`, fp);
        }
        return fp;
      }
    } catch {
      // fallback to caller metadata
    }
    return {
      channelId: sourceInfo.channelId,
      channelTitle: sourceInfo.channelTitle,
      messageIds,
      postDate: fallbackPostDate,
      textNormalized: normalizeTextForMatch(fallbackSnippet),
      mediaKeys: [],
      origFwdChannelId: null,
      origFwdPostId: null,
      origFwdDate: null,
    };
  }

  private async checkAlreadyReceivedInChat(
    client: TelegramClientType,
    inputPeer: ApiNamespace.InputPeerUser,
    fingerprint: PostFingerprint,
    maxPages = 3
  ): Promise<{ matched: boolean; floodWaitSeconds?: number; error?: string }> {
    const rawChannelNum = fingerprint.channelId.replace(/^-100/, '').replace(/^-/, '');
    const snippetNorm = fingerprint.textNormalized;
    const mediaKeysSet = new Set(fingerprint.mediaKeys);
    const msgIdSet = new Set(fingerprint.messageIds.map((id) => Number(id)));
    const PAGE_SIZE = 50;

    let offsetId = 0;

    try {
      for (let page = 0; page < maxPages; page++) {
        const batch = await withTimeout(
          client.getMessages(inputPeer, {
            limit: PAGE_SIZE,
            ...(offsetId > 0 ? { offsetId } : {}),
          }),
          20000,
          'HISTORY_TIMEOUT'
        );

        if (!batch || batch.length === 0) break;

        let oldestMsgId = 0;
        let oldestMsgDate = 0;

        for (const m of batch) {
          if (
            !m ||
            (!(m instanceof Api.Message) && (m as { className?: string })?.className !== 'Message')
          ) {
            continue;
          }

          if (typeof m.id === 'number' && (oldestMsgId === 0 || m.id < oldestMsgId)) {
            oldestMsgId = m.id;
          }
          if (typeof m.date === 'number' && m.date > 0) {
            oldestMsgDate = oldestMsgDate === 0 ? m.date : Math.min(oldestMsgDate, m.date);
          }

          // Match 1: Official forward from the exact source channel
          if (m.fwdFrom) {
            const fwdChannelPost = m.fwdFrom.channelPost ? Number(m.fwdFrom.channelPost) : 0;
            const fwdDate = m.fwdFrom.date ? Number(m.fwdFrom.date) : 0;
            const fromId = m.fwdFrom.fromId as
              | { channelId?: { toString(): string } }
              | undefined;
            const fromChannelNum =
              fromId && fromId.channelId !== undefined ? fromId.channelId.toString() : null;

            if (fromChannelNum && fromChannelNum === rawChannelNum) {
              if (
                (fwdChannelPost > 0 && msgIdSet.has(fwdChannelPost)) ||
                (fingerprint.postDate > 0 && fwdDate === fingerprint.postDate)
              ) {
                return { matched: true };
              }
            }

            // Match 2: Channel post itself was forwarded from another channel -> match original fwdFrom
            if (
              fingerprint.origFwdChannelId &&
              fromChannelNum === fingerprint.origFwdChannelId &&
              ((fingerprint.origFwdPostId && fwdChannelPost === fingerprint.origFwdPostId) ||
                (fingerprint.origFwdDate && fwdDate === fingerprint.origFwdDate))
            ) {
              return { matched: true };
            }

            // Match 3: Forward by channel title + channelPost ID fallback
            if (
              m.out &&
              fwdChannelPost > 0 &&
              msgIdSet.has(fwdChannelPost) &&
              m.fwdFrom.fromName &&
              m.fwdFrom.fromName === fingerprint.channelTitle
            ) {
              return { matched: true };
            }
          }

          // Match 4: Exact media ID match (catches photos, videos, documents, albums even with dropAuthor=true & no caption)
          if (m.out && mediaKeysSet.size > 0 && m.media) {
            const mk = extractMediaKey(m.media);
            if (mk && mediaKeysSet.has(mk)) {
              return { matched: true };
            }
          }

          // Match 5: Normalized outgoing text / caption match (works with dropAuthor=true or copied message)
          if (m.out && snippetNorm.length >= 6 && m.message) {
            const msgNorm = normalizeTextForMatch(m.message);
            if (
              msgNorm.length >= 6 &&
              (msgNorm === snippetNorm ||
                msgNorm.includes(snippetNorm) ||
                (msgNorm.length >= 20 && snippetNorm.includes(msgNorm)))
            ) {
              return { matched: true };
            }
          }
        }

        // Stop paging if fewer than PAGE_SIZE returned, or we already passed older than postDate
        if (batch.length < PAGE_SIZE || oldestMsgId === 0 || oldestMsgId === offsetId) {
          break;
        }
        if (fingerprint.postDate > 0 && oldestMsgDate > 0 && oldestMsgDate < fingerprint.postDate - 300) {
          break;
        }
        offsetId = oldestMsgId;
      }

      return { matched: false };
    } catch (err) {
      const errCode = getTelegramErrorCode(err);
      const floodMatch = errCode.match(/FLOOD_WAIT_(\d+)/);
      const explicitSeconds = (err as { seconds?: number })?.seconds;
      const waitSecs = explicitSeconds || (floodMatch ? Number(floodMatch[1]) : 0);
      if (waitSecs > 0) {
        return { matched: false, floodWaitSeconds: waitSecs };
      }
      return { matched: false, error: translateTelegramError(err) };
    }
  }

  private broadcastScanState(accountId: string, scan: DeliveryScanState) {
    const listeners = this.scanSseListenersByAccount.get(accountId);
    if (!listeners || listeners.size === 0) return;
    const payload = `data: ${JSON.stringify(scan)}\n\n`;
    for (const res of listeners) {
      try {
        res.write(payload);
      } catch {
        listeners.delete(res);
      }
    }
  }

  attachScanSseListener(token: string, res: Response) {
    const ctx = this.requireConnected(token);
    const accountId = ctx.user!.id;
    let listeners = this.scanSseListenersByAccount.get(accountId);
    if (!listeners) {
      listeners = new Set();
      this.scanSseListenersByAccount.set(accountId, listeners);
    }
    listeners.add(res);

    const active = this.activeScansByAccount.get(accountId);
    if (active) {
      try {
        res.write(`data: ${JSON.stringify(active.scan)}\n\n`);
      } catch {
        listeners.delete(res);
      }
    }
    res.on('close', () => {
      listeners?.delete(res);
    });
  }

  getDeliveryScanState(token: string): DeliveryScanState | null {
    const ctx = this.requireConnected(token);
    const accountId = ctx.user!.id;
    return this.activeScansByAccount.get(accountId)?.scan || null;
  }

  stopDeliveryScan(token: string): DeliveryScanState {
    const ctx = this.requireConnected(token);
    const accountId = ctx.user!.id;
    const runtime = this.activeScansByAccount.get(accountId);
    if (!runtime) {
      throw new Error('اسکن فعالی برای توقف وجود ندارد.');
    }
    runtime.abortFlag = true;
    if (runtime.scan.status === 'running' || runtime.scan.status === 'flood_wait') {
      runtime.scan.status = 'stopped';
      runtime.scan.currentRecipientName = null;
      runtime.scan.floodWaitSeconds = 0;
      runtime.scan.finishedAt = Date.now();
      this.broadcastScanState(accountId, runtime.scan);
    }
    return runtime.scan;
  }

  async startDeliveryScan(
    token: string,
    config: DeliveryScanConfig
  ): Promise<DeliveryScanState> {
    const ctx = this.requireConnected(token);
    const accountId = ctx.user!.id;

    // Stop any previous running scan cleanly
    const prev = this.activeScansByAccount.get(accountId);
    if (prev && (prev.scan.status === 'running' || prev.scan.status === 'flood_wait')) {
      prev.abortFlag = true;
    }

    const sourceInfo = ctx.sourceEntitiesCache.get(config.sourceKey);
    if (!sourceInfo) {
      throw new Error('اطلاعات کانال مبدأ در نشست یافت نشد. لطفاً دوباره پیام کانال را بارگذاری کنید.');
    }

    const messageIds = (config.messageIds || [])
      .map((id) => Number(id))
      .filter((id) => Number.isInteger(id) && id > 0);
    if (messageIds.length === 0) {
      throw new Error('شناسه پیام کانال معتبر نیست.');
    }

    const uniqueTargetIds = Array.from(new Set(config.targetUserIds || []));
    const recipients: CachedDialog[] = [];
    for (const uid of uniqueTargetIds) {
      const found = ctx.dialogsCache.get(String(uid));
      if (found) recipients.push(found);
    }
    if (recipients.length === 0) {
      throw new Error('چتی برای بررسی پیدا نشد. لطفاً لیست چت‌های شخصی را بارگذاری کنید.');
    }

    const postDate = Number(config.postDate) || 0;
    const postTextSnippet = String(config.postTextSnippet || '').trim().slice(0, 140);
    const ignorePostDateShortcut = Boolean(config.ignorePostDateShortcut);
    const fingerprint = await this.resolvePostFingerprint(
      ctx,
      sourceInfo,
      messageIds,
      postTextSnippet,
      postDate
    );
    const effectivePostDate = fingerprint.postDate || postDate;
    const deliveredInHistory = jobStore.getDeliveredUserIdsForPost(
      accountId,
      sourceInfo.channelId,
      messageIds[0]
    );

    const alreadySentIds: string[] = [];
    const notSentIds: string[] = [];
    const errorIds: string[] = [];
    const needsTelegramCheck: CachedDialog[] = [];
    let instantNotSentCount = 0;

    // Fast synchronous pre-pass (0 Telegram API calls!)
    for (const r of recipients) {
      if (deliveredInHistory.has(r.summary.id)) {
        alreadySentIds.push(r.summary.id);
      } else if (
        !ignorePostDateShortcut &&
        effectivePostDate > 0 &&
        r.summary.lastMessageDate > 0 &&
        r.summary.lastMessageDate < effectivePostDate - 300
      ) {
        // Chat had no messages since before the channel post existed => 100% NOT sent
        notSentIds.push(r.summary.id);
        instantNotSentCount++;
      } else {
        needsTelegramCheck.push(r);
      }
    }

    const scan: DeliveryScanState = {
      id: crypto.randomUUID(),
      accountId,
      sourceChannelId: sourceInfo.channelId,
      sourceChannelTitle: sourceInfo.channelTitle,
      messageIds,
      status: needsTelegramCheck.length === 0 ? 'completed' : 'running',
      total: recipients.length,
      checked: alreadySentIds.length + notSentIds.length,
      alreadySentIds,
      notSentIds,
      errorIds,
      instantNotSentCount,
      floodWaitSeconds: 0,
      currentRecipientName: null,
      startedAt: Date.now(),
      finishedAt: needsTelegramCheck.length === 0 ? Date.now() : null,
    };

    const runtime: ActiveScanRuntime = {
      scan,
      client: ctx.client,
      abortFlag: false,
    };

    this.activeScansByAccount.set(accountId, runtime);
    this.broadcastScanState(accountId, scan);

    if (needsTelegramCheck.length === 0) {
      return scan;
    }

    // Async Telegram check for chats active after postDate
    (async () => {
      let paceDelayMs = 150;
      let lastBroadcastAt = Date.now();

      const sleepScan = async (ms: number): Promise<boolean> => {
        const step = 150;
        let elapsed = 0;
        while (elapsed < ms) {
          if (runtime.abortFlag) return false;
          await new Promise((r) => setTimeout(r, Math.min(step, ms - elapsed)));
          elapsed += step;
        }
        return !runtime.abortFlag;
      };

      const handleScanFlood = async (waitSecs: number): Promise<boolean> => {
        paceDelayMs = Math.min(800, paceDelayMs + 200);
        const totalWait = Math.min(3600, Math.max(3, waitSecs + 2));
        runtime.scan.status = 'flood_wait';
        for (let s = totalWait; s > 0; s--) {
          if (runtime.abortFlag) return false;
          runtime.scan.floodWaitSeconds = s;
          this.broadcastScanState(accountId, runtime.scan);
          const ok = await sleepScan(1000);
          if (!ok) return false;
        }
        if (runtime.abortFlag) return false;
        runtime.scan.floodWaitSeconds = 0;
        runtime.scan.status = 'running';
        this.broadcastScanState(accountId, runtime.scan);
        return true;
      };

      for (let i = 0; i < needsTelegramCheck.length; i++) {
        if (runtime.abortFlag) break;
        const target = needsTelegramCheck[i];
        runtime.scan.currentRecipientName = target.summary.fullName;

        try {
          if (!runtime.client.connected) {
            await withTimeout(runtime.client.connect(), 20000, 'CONNECT_TIMEOUT').catch(() => {});
          }

          let res = await this.checkAlreadyReceivedInChat(
            runtime.client,
            target.inputPeer,
            fingerprint,
            3
          );

          if (res.floodWaitSeconds && res.floodWaitSeconds > 0) {
            const ok = await handleScanFlood(res.floodWaitSeconds);
            if (!ok) break;
            res = await this.checkAlreadyReceivedInChat(
              runtime.client,
              target.inputPeer,
              fingerprint,
              3
            );
          }

          if (res.matched) {
            runtime.scan.alreadySentIds.push(target.summary.id);
          } else if (res.error) {
            runtime.scan.errorIds.push(target.summary.id);
          } else {
            runtime.scan.notSentIds.push(target.summary.id);
          }
        } catch {
          runtime.scan.errorIds.push(target.summary.id);
        }

        runtime.scan.checked++;

        const now = Date.now();
        if (now - lastBroadcastAt >= 350 || i === needsTelegramCheck.length - 1) {
          lastBroadcastAt = now;
          this.broadcastScanState(accountId, runtime.scan);
        }

        if (i < needsTelegramCheck.length - 1 && !runtime.abortFlag) {
          const ok = await sleepScan(paceDelayMs);
          if (!ok) break;
        }
      }

      runtime.scan.status = runtime.abortFlag ? 'stopped' : 'completed';
      runtime.scan.currentRecipientName = null;
      runtime.scan.floodWaitSeconds = 0;
      runtime.scan.finishedAt = Date.now();
      this.broadcastScanState(accountId, runtime.scan);
    })().catch(() => {
      runtime.scan.status = 'stopped';
      runtime.scan.currentRecipientName = null;
      runtime.scan.floodWaitSeconds = 0;
      runtime.scan.finishedAt = Date.now();
      this.broadcastScanState(accountId, runtime.scan);
    });

    return scan;
  }

  async resumeRemainingFromJob(
    token: string,
    jobId: string,
    opts: {
      targetDurationHours?: number | null;
      delaySeconds?: number;
      dropAuthor?: boolean;
      silent?: boolean;
      skipAlreadyDelivered?: boolean;
    } = {}
  ): Promise<ForwardingJobState> {
    const ctx = this.requireConnected(token);
    const accountId = ctx.user!.id;

    const existingActive = this.activeJobsByAccount.get(accountId);
    if (existingActive && isJobStatusActive(existingActive.job.status)) {
      throw new Error('یک عملیات فوروارد هم‌اکنون در حال اجرا است. ابتدا آن را متوقف کنید.');
    }

    const oldJob = jobStore.getJobById(accountId, jobId);
    if (!oldJob) {
      throw new Error('درخواست قبلی مورد نظر یافت نشد.');
    }

    const remainingIds = oldJob.logs
      .filter((entry) => entry.status !== 'sent' && entry.status !== 'already_sent')
      .map((entry) => entry.userId);

    if (remainingIds.length === 0) {
      throw new Error('همه گیرندگان این درخواست قبلاً پیام را دریافت کرده‌اند.');
    }

    await this.ensureClientConnected(ctx);

    // Resolve and cache source channel entity
    const sourceKey = `ch_${oldJob.sourceChannelId}`;
    if (!ctx.sourceEntitiesCache.has(sourceKey)) {
      const cachedChannel = ctx.channelsCache.get(oldJob.sourceChannelId);
      let entity: ApiNamespace.TypeEntityLike;
      if (cachedChannel) {
        entity = cachedChannel.entity;
      } else {
        const ref = oldJob.sourceChannelUsername || oldJob.sourceChannelId;
        try {
          entity = await withTimeout(ctx.client.getEntity(ref), 25000, 'CONNECT_TIMEOUT');
        } catch {
          // If numeric id failed before dialogs loaded, load dialogs once and retry
          await this.getPrivateChatsBatch(token, false);
          entity = await withTimeout(ctx.client.getEntity(ref), 25000, 'CONNECT_TIMEOUT');
        }
      }
      ctx.sourceEntitiesCache.set(sourceKey, {
        entity,
        channelId: oldJob.sourceChannelId,
        channelTitle: oldJob.sourceChannelTitle,
        channelUsername: oldJob.sourceChannelUsername,
      });
    }

    // Ensure all remaining recipient peers are loaded in dialogsCache
    const missingCount = () => remainingIds.filter((id) => !ctx.dialogsCache.has(id)).length;
    if (missingCount() > 0) {
      let guard = 0;
      while (missingCount() > 0 && guard < 40) {
        guard++;
        const batch = await this.getPrivateChatsBatch(token, false);
        if (!batch.hasMore) break;
      }
    }

    const availableRemainingIds = remainingIds.filter((id) => ctx.dialogsCache.has(id));
    if (availableRemainingIds.length === 0) {
      throw new Error(
        'چت‌های باقی‌مانده در لیست چت‌های اکانت پیدا نشدند. لطفاً ابتدا لیست چت‌های شخصی را بارگذاری کنید.'
      );
    }

    return this.startForwardingJob(token, {
      sourceKey,
      messageIds: oldJob.messageIds,
      targetUserIds: availableRemainingIds,
      delaySeconds: opts.delaySeconds ?? oldJob.delaySeconds,
      jitterSeconds: 2,
      targetDurationHours:
        opts.targetDurationHours !== undefined
          ? opts.targetDurationHours
          : oldJob.targetDurationHours,
      dropAuthor: opts.dropAuthor !== undefined ? opts.dropAuthor : oldJob.dropAuthor,
      silent: opts.silent !== undefined ? opts.silent : oldJob.silent,
      skipAlreadyDelivered: opts.skipAlreadyDelivered !== false,
      postTextSnippet: oldJob.postTextSnippet,
    });
  }

  async startForwardingJob(
    token: string,
    config: ForwardingJobConfig
  ): Promise<ForwardingJobState> {
    const ctx = this.requireConnected(token);
    const accountId = ctx.user!.id;

    const existingActive = this.activeJobsByAccount.get(accountId);
    if (existingActive && isJobStatusActive(existingActive.job.status)) {
      throw new Error('یک عملیات فوروارد هم‌اکنون در حال اجرا است. ابتدا آن را متوقف کنید.');
    }

    const sourceInfo = ctx.sourceEntitiesCache.get(config.sourceKey);
    if (!sourceInfo) {
      throw new Error('اطلاعات کانال مبدأ در نشست یافت نشد. لطفاً دوباره پیام کانال را بارگذاری کنید.');
    }

    const messageIds = (config.messageIds || [])
      .map((id) => Number(id))
      .filter((id) => Number.isInteger(id) && id > 0);
    if (messageIds.length === 0) {
      throw new Error('شناسه پیام کانال معتبر نیست.');
    }

    const uniqueTargetIds = Array.from(new Set(config.targetUserIds || []));
    if (uniqueTargetIds.length === 0) {
      throw new Error('حداقل یک چت شخصی را برای ارسال انتخاب کنید.');
    }

    const recipients: CachedDialog[] = [];
    for (const uid of uniqueTargetIds) {
      const found = ctx.dialogsCache.get(String(uid));
      if (found) recipients.push(found);
    }
    if (recipients.length === 0) {
      throw new Error('چت‌های انتخاب‌شده در لیست چت‌های شخصی یافت نشدند. لطفاً لیست را بروزرسانی کنید.');
    }

    const rawDurationHours =
      config.targetDurationHours !== undefined && config.targetDurationHours !== null
        ? Number(config.targetDurationHours)
        : null;
    const targetDurationHours =
      rawDurationHours !== null && Number.isFinite(rawDurationHours) && rawDurationHours > 0
        ? Math.min(72, Math.max(0.5, rawDurationHours))
        : null;

    let delaySeconds: number;
    let jitterSeconds: number;

    if (targetDurationHours !== null) {
      const intervals = Math.max(1, recipients.length - 1);
      const computed = (targetDurationHours * 3600) / intervals;
      delaySeconds = Math.min(3600, Math.max(2, Number(computed.toFixed(2))));
      // Organic ±15% jitter capped between 0.5s and 20s so average duration stays on target
      jitterSeconds = Math.min(20, Math.max(0.5, Number((delaySeconds * 0.15).toFixed(2))));
    } else {
      delaySeconds = Math.min(3600, Math.max(2, Number(config.delaySeconds) || 4));
      jitterSeconds = Math.min(30, Math.max(0, Number(config.jitterSeconds) || 2));
    }

    const skipAlreadyDelivered = config.skipAlreadyDelivered !== false;
    const postTextSnippet = String(config.postTextSnippet || '').trim().slice(0, 140);
    const postDate = Number(config.postDate) || 0;
    const jobFingerprint = await this.resolvePostFingerprint(
      ctx,
      sourceInfo,
      messageIds,
      postTextSnippet,
      postDate
    );
    const effectiveJobPostDate = jobFingerprint.postDate || postDate;

    const initialLogs: ForwardingLogEntry[] = recipients.map((r) => ({
      userId: r.summary.id,
      fullName: r.summary.fullName,
      username: r.summary.username,
      status: 'pending',
      timestamp: Date.now(),
    }));

    const job: ForwardingJobState = {
      id: crypto.randomUUID(),
      accountId,
      sourceChannelId: sourceInfo.channelId,
      sourceChannelTitle: sourceInfo.channelTitle,
      sourceChannelUsername: sourceInfo.channelUsername,
      messageIds,
      postTextSnippet,
      status: 'running',
      total: recipients.length,
      sent: 0,
      alreadySent: 0,
      failed: 0,
      skipped: 0,
      currentRecipientName: null,
      floodWaitSeconds: 0,
      startedAt: Date.now(),
      finishedAt: null,
      delaySeconds,
      targetDurationHours,
      dropAuthor: Boolean(config.dropAuthor),
      silent: Boolean(config.silent),
      skipAlreadyDelivered,
      logs: initialLogs,
    };

    const runtime: ActiveJobRuntime = {
      job,
      client: ctx.client,
      abortFlag: false,
      paused: false,
    };

    this.activeJobsByAccount.set(accountId, runtime);
    this.broadcastJobState(accountId, job, true);

    const deliveredInHistory = skipAlreadyDelivered
      ? jobStore.getDeliveredUserIdsForPost(accountId, sourceInfo.channelId, messageIds[0])
      : new Set<string>();

    // Run resilient async background loop
    (async () => {
      let currentSourceEntity: ApiNamespace.TypeEntityLike = sourceInfo.entity;

      const handleFloodWait = async (waitSecs: number): Promise<boolean> => {
        const totalWait = Math.min(3600, Math.max(3, waitSecs + 2));
        runtime.job.status = 'flood_wait';
        for (let s = totalWait; s > 0; s--) {
          if (runtime.abortFlag) return false;
          runtime.job.floodWaitSeconds = s;
          this.broadcastJobState(accountId, runtime.job, false);
          const ok = await this.interruptibleSleep(runtime, 1000);
          if (!ok) return false;
        }
        if (runtime.abortFlag) return false;
        runtime.job.floodWaitSeconds = 0;
        runtime.job.status = runtime.paused ? 'paused' : 'running';
        this.broadcastJobState(accountId, runtime.job, false);
        return this.waitWhilePaused(runtime);
      };

      for (let i = 0; i < recipients.length; i++) {
        if (runtime.abortFlag) break;
        const shouldContinue = await this.waitWhilePaused(runtime);
        if (!shouldContinue) break;

        const target = recipients[i];
        const logEntry = runtime.job.logs[i];
        runtime.job.currentRecipientName = target.summary.fullName;
        this.broadcastJobState(accountId, runtime.job, false);

        try {
          // Layer 1: Instant check against local persisted history (0 Telegram API calls)
          if (skipAlreadyDelivered && deliveredInHistory.has(target.summary.id)) {
            logEntry.status = 'already_sent';
            logEntry.timestamp = Date.now();
            runtime.job.alreadySent++;
            this.broadcastJobState(accountId, runtime.job, false);
            continue;
          }

          await this.ensureRuntimeConnected(accountId, runtime);

          // Layer 2: Live deep check inside the recipient's Telegram chat (up to 150 messages)
          const chatOlderThanPost =
            effectiveJobPostDate > 0 &&
            target.summary.lastMessageDate > 0 &&
            target.summary.lastMessageDate < effectiveJobPostDate - 300;
          if (skipAlreadyDelivered && !chatOlderThanPost) {
            let checkRes = await this.checkAlreadyReceivedInChat(
              runtime.client,
              target.inputPeer,
              jobFingerprint,
              3
            );
            if (checkRes.floodWaitSeconds && checkRes.floodWaitSeconds > 0) {
              const ok = await handleFloodWait(checkRes.floodWaitSeconds);
              if (!ok) break;
              checkRes = await this.checkAlreadyReceivedInChat(
                runtime.client,
                target.inputPeer,
                jobFingerprint,
                3
              );
            }
            if (checkRes.matched) {
              logEntry.status = 'already_sent';
              logEntry.timestamp = Date.now();
              runtime.job.alreadySent++;
              deliveredInHistory.add(target.summary.id);
              this.broadcastJobState(accountId, runtime.job, false);
              // Short polite pause only (no full broadcast delay for skipped chats)
              const ok = await this.interruptibleSleep(runtime, 350, true);
              if (!ok) break;
              continue;
            }
          }

          let delivered = false;
          let networkAttempts = 0;
          let floodWaits = 0;

          while (!delivered && !runtime.abortFlag) {
            try {
              await this.ensureRuntimeConnected(accountId, runtime);
              await withTimeout(
                runtime.client.forwardMessages(target.inputPeer, {
                  messages: messageIds,
                  fromPeer: currentSourceEntity,
                  dropAuthor: Boolean(config.dropAuthor),
                  silent: Boolean(config.silent),
                }),
                30000,
                'FORWARD_TIMEOUT'
              );

              logEntry.status = 'sent';
              logEntry.timestamp = Date.now();
              target.summary.lastMessageDate = Math.floor(Date.now() / 1000);
              runtime.job.sent++;
              deliveredInHistory.add(target.summary.id);
              delivered = true;
            } catch (err) {
              const errCode = getTelegramErrorCode(err);
              const floodMatch = errCode.match(/FLOOD_WAIT_(\d+)/);
              const explicitSeconds = (err as { seconds?: number })?.seconds;
              const waitSecs = explicitSeconds || (floodMatch ? Number(floodMatch[1]) : 0);

              if (waitSecs > 0 && floodWaits < 15) {
                floodWaits++;
                const ok = await handleFloodWait(waitSecs);
                if (!ok) break;
                continue;
              }

              if (!isPermanentRecipientError(errCode) && networkAttempts < 4) {
                networkAttempts++;
                console.warn(
                  `[TelegramManager] Transient error forwarding to ${target.summary.id} (attempt ${networkAttempts}):`,
                  errCode
                );
                await runtime.client.disconnect().catch(() => {});
                const ok = await this.interruptibleSleep(runtime, 5000 * networkAttempts, true);
                if (!ok) break;
                try {
                  await this.ensureRuntimeConnected(accountId, runtime);
                  // Re-resolve source entity if client switched or lost entity cache
                  const ref = sourceInfo.channelUsername || sourceInfo.channelId;
                  currentSourceEntity = await withTimeout(
                    runtime.client.getEntity(ref),
                    20000,
                    'CONNECT_TIMEOUT'
                  ).catch(() => currentSourceEntity);
                } catch {
                  // will retry on next loop iteration
                }
                continue;
              }

              // Permanent error for this recipient (or exhausted retries)
              logEntry.status = 'failed';
              logEntry.error = translateTelegramError(err);
              logEntry.timestamp = Date.now();
              runtime.job.failed++;
              break;
            }
          }
        } catch (unexpectedErr) {
          console.error('[TelegramManager] Unexpected recipient loop error:', unexpectedErr);
          if (logEntry.status === 'pending') {
            logEntry.status = 'failed';
            logEntry.error = translateTelegramError(unexpectedErr);
            logEntry.timestamp = Date.now();
            runtime.job.failed++;
          }
        }

        this.broadcastJobState(accountId, runtime.job, false);

        if (i < recipients.length - 1 && !runtime.abortFlag) {
          let waitMs: number;
          if (targetDurationHours !== null) {
            const centeredOffset = (Math.random() * 2 - 1) * jitterSeconds * 1000;
            waitMs = Math.max(1500, Math.round(delaySeconds * 1000 + centeredOffset));
          } else {
            const jitterMs =
              jitterSeconds > 0 ? Math.floor(Math.random() * jitterSeconds * 1000) : 0;
            waitMs = Math.round(delaySeconds * 1000 + jitterMs);
          }
          const ok = await this.interruptibleSleep(runtime, waitMs, true);
          if (!ok) break;
        }
      }

      if (runtime.abortFlag) {
        for (const entry of runtime.job.logs) {
          if (entry.status === 'pending') {
            entry.status = 'skipped';
            runtime.job.skipped++;
          }
        }
        runtime.job.status = 'stopped';
      } else {
        runtime.job.status = 'completed';
      }
      runtime.job.currentRecipientName = null;
      runtime.job.floodWaitSeconds = 0;
      runtime.job.finishedAt = Date.now();
      this.broadcastJobState(accountId, runtime.job, true);

      // If no active session still references runtime.client, disconnect cleanly after completion
      const stillReferenced = Array.from(this.sessions.values()).some(
        (s) => s.client === runtime.client
      );
      if (!stillReferenced) {
        await runtime.client.disconnect().catch(() => {});
      }
    })().catch((fatalErr) => {
      console.error('[TelegramManager] Fatal forwarding job error:', fatalErr);
      runtime.job.status = 'stopped';
      runtime.job.currentRecipientName = null;
      runtime.job.floodWaitSeconds = 0;
      runtime.job.finishedAt = Date.now();
      this.broadcastJobState(accountId, runtime.job, true);
    });

    return job;
  }
}

export const telegramManager = new TelegramManager();
