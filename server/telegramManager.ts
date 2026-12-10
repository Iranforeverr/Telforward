import crypto from 'crypto';
import type { Response } from 'express';
import telegramPkg from 'telegram';
import type { TelegramClient as TelegramClientType } from 'telegram';
import type { Api as ApiNamespace } from 'telegram';
import type {
  AccountProfile,
  ChannelMessagePreview,
  ChannelSummary,
  ForwardingJobState,
  ForwardingLogEntry,
  MediaKind,
  PrivateChatDialog,
  PrivateChatsBatchResponse,
} from '../shared/types.js';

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

interface ForwardingJobConfig {
  sourceKey: string;
  messageIds: number[];
  targetUserIds: string[];
  delaySeconds: number;
  jitterSeconds: number;
  targetDurationHours?: number | null;
  dropAuthor: boolean;
  silent: boolean;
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
  sourceEntitiesCache: Map<string, ApiNamespace.TypeEntityLike>;
  job: ForwardingJobState | null;
  jobAbortFlag: boolean;
  jobPaused: boolean;
  sseListeners: Set<Response>;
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
  return `خطای تلگرام: ${code}`;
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

  constructor() {
    // Cleanup idle sessions older than 3 hours with no running job
    const timer = setInterval(() => {
      const now = Date.now();
      for (const [token, ctx] of this.sessions.entries()) {
        const isJobActive =
          ctx.job &&
          (ctx.job.status === 'running' ||
            ctx.job.status === 'paused' ||
            ctx.job.status === 'flood_wait');
        if (!isJobActive && now - ctx.lastActivityAt > 3 * 60 * 60 * 1000) {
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
        job: null,
        jobAbortFlag: false,
        jobPaused: false,
        sseListeners: new Set(),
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
        job: null,
        jobAbortFlag: false,
        jobPaused: false,
        sseListeners: new Set(),
        lastActivityAt: Date.now(),
      });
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
    ctx.jobAbortFlag = true;
    for (const res of ctx.sseListeners) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    ctx.sseListeners.clear();
    await ctx.client.disconnect().catch(() => {});
    this.sessions.delete(token);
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
      ctx.sourceEntitiesCache.set(sourceKey, entity);

      for (const msg of messages) {
        if (!msg || !(msg instanceof Api.Message)) continue;
        // Skip service messages
        if (!msg.message && !msg.media) continue;

        const groupId = msg.groupedId ? msg.groupedId.toString() : null;
        if (groupId) {
          if (seenGroups.has(groupId)) continue;
          seenGroups.add(groupId);
          const groupMsgs = messages
            .filter((m) => m instanceof Api.Message && m.groupedId?.toString() === groupId)
            .map((m) => m.id)
            .sort((a, b) => a - b);

          previews.push({
            sourceKey,
            channelId,
            channelTitle,
            channelUsername,
            messageId: msg.id,
            albumMessageIds: groupMsgs.length > 0 ? groupMsgs : [msg.id],
            isAlbum: groupMsgs.length > 1,
            text:
              messages.find(
                (m) =>
                  m instanceof Api.Message &&
                  m.groupedId?.toString() === groupId &&
                  m.message
              )?.message ||
              msg.message ||
              '',
            mediaKind: detectMediaKind(msg),
            date: msg.date,
            views: msg.views ?? null,
            noforwards,
          });
        } else {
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
          albumMessageIds = matched.map((m) => m.id).sort((a, b) => a - b);
          if (!text) {
            text = matched.find((m) => Boolean(m.message))?.message || '';
          }
        }
      }

      const sourceKey = `ch_${channelId}`;
      ctx.sourceEntitiesCache.set(sourceKey, entity);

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

  private broadcastJobState(ctx: SessionContext) {
    if (!ctx.job) return;
    const payload = `data: ${JSON.stringify(ctx.job)}\n\n`;
    for (const res of ctx.sseListeners) {
      try {
        res.write(payload);
      } catch {
        ctx.sseListeners.delete(res);
      }
    }
  }

  attachSseListener(token: string, res: Response) {
    const ctx = this.requireConnected(token);
    ctx.sseListeners.add(res);
    if (ctx.job) {
      res.write(`data: ${JSON.stringify(ctx.job)}\n\n`);
    }
    res.on('close', () => {
      ctx.sseListeners.delete(res);
    });
  }

  getJobState(token: string): ForwardingJobState | null {
    const ctx = this.requireConnected(token);
    return ctx.job;
  }

  pauseJob(token: string): ForwardingJobState {
    const ctx = this.requireConnected(token);
    if (!ctx.job || (ctx.job.status !== 'running' && ctx.job.status !== 'flood_wait')) {
      throw new Error('عملیات فعالی برای توقف موقت وجود ندارد.');
    }
    ctx.jobPaused = true;
    ctx.job.status = 'paused';
    this.broadcastJobState(ctx);
    return ctx.job;
  }

  resumeJob(token: string): ForwardingJobState {
    const ctx = this.requireConnected(token);
    if (!ctx.job || ctx.job.status !== 'paused') {
      throw new Error('عملیات در حالت توقف موقت نیست.');
    }
    ctx.jobPaused = false;
    ctx.job.status = 'running';
    this.broadcastJobState(ctx);
    return ctx.job;
  }

  stopJob(token: string): ForwardingJobState {
    const ctx = this.requireConnected(token);
    if (!ctx.job) {
      throw new Error('عملیات فعالی وجود ندارد.');
    }
    ctx.jobAbortFlag = true;
    ctx.jobPaused = false;
    ctx.job.status = 'stopped';
    ctx.job.finishedAt = Date.now();
    this.broadcastJobState(ctx);
    return ctx.job;
  }

  private async interruptibleSleep(
    ctx: SessionContext,
    ms: number,
    respectPause = false
  ): Promise<boolean> {
    const step = 250;
    let elapsed = 0;
    while (elapsed < ms) {
      if (ctx.jobAbortFlag) return false;
      if (respectPause && ctx.jobPaused) {
        await new Promise((r) => setTimeout(r, step));
        continue;
      }
      await new Promise((r) => setTimeout(r, Math.min(step, ms - elapsed)));
      elapsed += step;
    }
    return !ctx.jobAbortFlag;
  }

  private async waitWhilePaused(ctx: SessionContext): Promise<boolean> {
    while (ctx.jobPaused && !ctx.jobAbortFlag) {
      await new Promise((r) => setTimeout(r, 250));
    }
    return !ctx.jobAbortFlag;
  }

  async startForwardingJob(
    token: string,
    config: ForwardingJobConfig
  ): Promise<ForwardingJobState> {
    const ctx = this.requireConnected(token);

    if (
      ctx.job &&
      (ctx.job.status === 'running' ||
        ctx.job.status === 'paused' ||
        ctx.job.status === 'flood_wait')
    ) {
      throw new Error('یک عملیات فوروارد هم‌اکنون در حال اجرا است. ابتدا آن را متوقف کنید.');
    }

    const sourceEntity = ctx.sourceEntitiesCache.get(config.sourceKey);
    if (!sourceEntity) {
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

    const initialLogs: ForwardingLogEntry[] = recipients.map((r) => ({
      userId: r.summary.id,
      fullName: r.summary.fullName,
      username: r.summary.username,
      status: 'pending',
      timestamp: Date.now(),
    }));

    ctx.jobAbortFlag = false;
    ctx.jobPaused = false;
    ctx.job = {
      id: crypto.randomUUID(),
      status: 'running',
      total: recipients.length,
      sent: 0,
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
      logs: initialLogs,
    };

    this.broadcastJobState(ctx);

    // Run async background loop
    (async () => {
      for (let i = 0; i < recipients.length; i++) {
        if (ctx.jobAbortFlag) break;
        const shouldContinue = await this.waitWhilePaused(ctx);
        if (!shouldContinue || !ctx.job) break;

        const target = recipients[i];
        const logEntry = ctx.job.logs[i];
        ctx.job.currentRecipientName = target.summary.fullName;
        this.broadcastJobState(ctx);

        let delivered = false;
        let attempts = 0;

        while (!delivered && attempts < 3 && !ctx.jobAbortFlag) {
          attempts++;
          try {
            await ctx.client.forwardMessages(target.inputPeer, {
              messages: messageIds,
              fromPeer: sourceEntity,
              dropAuthor: Boolean(config.dropAuthor),
              silent: Boolean(config.silent),
            });

            logEntry.status = 'sent';
            logEntry.timestamp = Date.now();
            ctx.job.sent++;
            delivered = true;
          } catch (err) {
            const errCode = getTelegramErrorCode(err);
            const floodMatch = errCode.match(/FLOOD_WAIT_(\d+)/);
            const explicitSeconds = (err as { seconds?: number })?.seconds;
            const waitSecs = explicitSeconds || (floodMatch ? Number(floodMatch[1]) : 0);

            if (waitSecs > 0) {
              const totalWait = waitSecs + 2;
              ctx.job.status = 'flood_wait';
              for (let s = totalWait; s > 0; s--) {
                if (ctx.jobAbortFlag) break;
                ctx.job.floodWaitSeconds = s;
                this.broadcastJobState(ctx);
                const ok = await this.interruptibleSleep(ctx, 1000);
                if (!ok) break;
              }
              if (ctx.jobAbortFlag) break;
              ctx.job.floodWaitSeconds = 0;
              ctx.job.status = ctx.jobPaused ? 'paused' : 'running';
              this.broadcastJobState(ctx);
              await this.waitWhilePaused(ctx);
              continue;
            }

            // Non-flood permanent error for this recipient
            logEntry.status = 'failed';
            logEntry.error = translateTelegramError(err);
            logEntry.timestamp = Date.now();
            ctx.job.failed++;
            break;
          }
        }

        this.broadcastJobState(ctx);

        if (i < recipients.length - 1 && !ctx.jobAbortFlag) {
          let waitMs: number;
          if (targetDurationHours !== null) {
            // Centered ±jitter around delaySeconds so total finish time matches targetDurationHours
            const centeredOffset = (Math.random() * 2 - 1) * jitterSeconds * 1000;
            waitMs = Math.max(1500, Math.round(delaySeconds * 1000 + centeredOffset));
          } else {
            const jitterMs =
              jitterSeconds > 0 ? Math.floor(Math.random() * jitterSeconds * 1000) : 0;
            waitMs = Math.round(delaySeconds * 1000 + jitterMs);
          }
          const ok = await this.interruptibleSleep(ctx, waitMs, true);
          if (!ok) break;
        }
      }

      if (ctx.job) {
        if (ctx.jobAbortFlag) {
          for (const entry of ctx.job.logs) {
            if (entry.status === 'pending') {
              entry.status = 'skipped';
              ctx.job.skipped++;
            }
          }
          ctx.job.status = 'stopped';
        } else {
          ctx.job.status = 'completed';
        }
        ctx.job.currentRecipientName = null;
        ctx.job.floodWaitSeconds = 0;
        ctx.job.finishedAt = Date.now();
        this.broadcastJobState(ctx);
      }
    })().catch(() => {
      if (ctx.job) {
        ctx.job.status = 'stopped';
        ctx.job.finishedAt = Date.now();
        this.broadcastJobState(ctx);
      }
    });

    return ctx.job;
  }
}

export const telegramManager = new TelegramManager();
