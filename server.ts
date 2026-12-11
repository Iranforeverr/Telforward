import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { telegramManager } from './server/telegramManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length).trim();
  }
  return null;
}

function requireBearer(req: Request, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'توکن نشست ارسال نشده است.' });
    return;
  }
  (req as Request & { sessionToken: string }).sessionToken = token;
  next();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Auth routes
  app.post('/api/auth/send-code', async (req, res) => {
    try {
      const { apiId, apiHash, phoneNumber } = req.body || {};
      const result = await telegramManager.sendCode({ apiId, apiHash, phoneNumber });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در ارسال کد' });
    }
  });

  app.post('/api/auth/verify-code', requireBearer, async (req, res) => {
    try {
      const token = (req as Request & { sessionToken: string }).sessionToken;
      const { code } = req.body || {};
      const result = await telegramManager.verifyCode(token, code);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در تایید کد' });
    }
  });

  app.post('/api/auth/verify-password', requireBearer, async (req, res) => {
    try {
      const token = (req as Request & { sessionToken: string }).sessionToken;
      const { password } = req.body || {};
      const result = await telegramManager.verifyPassword(token, password);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در تایید رمز دومرحله‌ای' });
    }
  });

  app.post('/api/auth/session-connect', async (req, res) => {
    try {
      const { apiId, apiHash, sessionString } = req.body || {};
      const result = await telegramManager.connectWithSession({
        apiId,
        apiHash,
        sessionString,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در اتصال با رشته سشن' });
    }
  });

  app.get('/api/auth/status', requireBearer, (req, res) => {
    try {
      const token = (req as Request & { sessionToken: string }).sessionToken;
      res.json(telegramManager.getStatus(token));
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'نشست نامعتبر' });
    }
  });

  app.post('/api/auth/export-session', requireBearer, (req, res) => {
    try {
      const token = (req as Request & { sessionToken: string }).sessionToken;
      const sessionString = telegramManager.exportSessionString(token);
      res.json({ sessionString });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در دریافت رشته سشن' });
    }
  });

  app.post('/api/auth/disconnect', requireBearer, async (req, res) => {
    try {
      const token = (req as Request & { sessionToken: string }).sessionToken;
      await telegramManager.disconnect(token);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در قطع اتصال' });
    }
  });

  // Dialogs & channels
  app.get('/api/dialogs/private', requireBearer, async (req, res) => {
    try {
      const token = (req as Request & { sessionToken: string }).sessionToken;
      const reset = req.query.reset === '1' || req.query.reset === 'true';
      const batch = await telegramManager.getPrivateChatsBatch(token, reset);
      res.json(batch);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در دریافت چت‌های شخصی' });
    }
  });

  app.get('/api/channels', requireBearer, async (req, res) => {
    try {
      const token = (req as Request & { sessionToken: string }).sessionToken;
      const channels = await telegramManager.getChannels(token);
      res.json({ channels });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در دریافت لیست کانال‌ها' });
    }
  });

  app.get('/api/channels/:channelId/messages', requireBearer, async (req, res) => {
    try {
      const token = (req as Request & { sessionToken: string }).sessionToken;
      const channelId = String(req.params.channelId || '');
      const messages = await telegramManager.getChannelRecentMessages(token, channelId);
      res.json({ messages });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در دریافت پیام‌های کانال' });
    }
  });

  app.post('/api/channel/preview', requireBearer, async (req, res) => {
    try {
      const token = (req as Request & { sessionToken: string }).sessionToken;
      const { linkOrChannel, messageId } = req.body || {};
      const preview = await telegramManager.resolveChannelPost(
        token,
        String(linkOrChannel || ''),
        messageId ? Number(messageId) : undefined
      );
      res.json({ preview });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در دریافت پیام کانال' });
    }
  });

  // Forwarding engine
  app.post('/api/forward/start', requireBearer, async (req, res) => {
    try {
      const token = (req as Request & { sessionToken: string }).sessionToken;
      const job = await telegramManager.startForwardingJob(token, req.body || {});
      res.json({ job });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در شروع عملیات فوروارد' });
    }
  });

  app.post('/api/forward/pause', requireBearer, (req, res) => {
    try {
      const token = (req as Request & { sessionToken: string }).sessionToken;
      const job = telegramManager.pauseJob(token);
      res.json({ job });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در توقف موقت' });
    }
  });

  app.post('/api/forward/resume', requireBearer, (req, res) => {
    try {
      const token = (req as Request & { sessionToken: string }).sessionToken;
      const job = telegramManager.resumeJob(token);
      res.json({ job });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در ادامه ارسال' });
    }
  });

  app.post('/api/forward/stop', requireBearer, (req, res) => {
    try {
      const token = (req as Request & { sessionToken: string }).sessionToken;
      const job = telegramManager.stopJob(token);
      res.json({ job });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در لغو عملیات' });
    }
  });

  app.get('/api/forward/status', requireBearer, (req, res) => {
    try {
      const token = (req as Request & { sessionToken: string }).sessionToken;
      const job = telegramManager.getJobState(token);
      res.json({ job });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در دریافت وضعیت' });
    }
  });

  app.get('/api/forward/jobs', requireBearer, (req, res) => {
    try {
      const token = (req as Request & { sessionToken: string }).sessionToken;
      const history = telegramManager.getJobHistory(token);
      res.json(history);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در دریافت تاریخچه درخواست‌ها' });
    }
  });

  app.get('/api/forward/jobs/:jobId', requireBearer, (req, res) => {
    try {
      const token = (req as Request & { sessionToken: string }).sessionToken;
      const jobId = String(req.params.jobId || '');
      const job = telegramManager.getJobById(token, jobId);
      res.json({ job });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'درخواست مورد نظر یافت نشد' });
    }
  });

  app.post('/api/forward/jobs/:jobId/resume-remaining', requireBearer, async (req, res) => {
    try {
      const token = (req as Request & { sessionToken: string }).sessionToken;
      const jobId = String(req.params.jobId || '');
      const job = await telegramManager.resumeRemainingFromJob(token, jobId, req.body || {});
      res.json({ job });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در ادامه ارسال برای باقی‌مانده‌ها' });
    }
  });

  // SSE stream via query token fallback or Bearer? Wait: EventSource cannot send custom Authorization headers,
  // so we can also read Authorization header via fetch-based SSE or stick to clean polling / fetch stream!
  // Let's keep /api/forward/events accepting Authorization header via fetch ReadableStream on client so tokens never appear in URLs!
  app.get('/api/forward/events', requireBearer, (req, res) => {
    const token = (req as Request & { sessionToken: string }).sessionToken;
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    telegramManager.attachSseListener(token, res);
  });

  // Pre-send delivery scan (check who already received a post before forwarding)
  app.post('/api/forward/scan/start', requireBearer, async (req, res) => {
    try {
      const token = (req as Request & { sessionToken: string }).sessionToken;
      const scan = await telegramManager.startDeliveryScan(token, req.body || {});
      res.json({ scan });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در شروع بررسی' });
    }
  });

  app.post('/api/forward/scan/stop', requireBearer, (req, res) => {
    try {
      const token = (req as Request & { sessionToken: string }).sessionToken;
      const scan = telegramManager.stopDeliveryScan(token);
      res.json({ scan });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در توقف بررسی' });
    }
  });

  app.get('/api/forward/scan/status', requireBearer, (req, res) => {
    try {
      const token = (req as Request & { sessionToken: string }).sessionToken;
      const scan = telegramManager.getDeliveryScanState(token);
      res.json({ scan });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در دریافت وضعیت بررسی' });
    }
  });

  app.get('/api/forward/scan/events', requireBearer, (req, res) => {
    const token = (req as Request & { sessionToken: string }).sessionToken;
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    telegramManager.attachScanSseListener(token, res);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
