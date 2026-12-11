import fs from 'fs';
import path from 'path';
import type { ForwardingJobState, ForwardingJobSummary } from '../shared/types.js';

interface PersistedData {
  version: 1;
  jobsByAccount: Record<string, ForwardingJobState[]>;
}

const DATA_DIR = path.resolve(process.cwd(), '.telforward-data');
const JOBS_FILE = path.resolve(DATA_DIR, 'jobs.json');
const MAX_JOBS_PER_ACCOUNT = 25;

class JobStore {
  private data: PersistedData = { version: 1, jobsByAccount: {} };
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.loadFromDisk();
  }

  private loadFromDisk() {
    try {
      if (!fs.existsSync(JOBS_FILE)) return;
      const raw = fs.readFileSync(JOBS_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as PersistedData;
      if (parsed && typeof parsed === 'object' && parsed.jobsByAccount) {
        this.data = {
          version: 1,
          jobsByAccount: parsed.jobsByAccount,
        };
        // Any job that was marked running/paused/flood_wait before a server restart
        // is no longer executing in memory — mark it as stopped so the user can cleanly resume remaining recipients.
        let mutated = false;
        for (const jobs of Object.values(this.data.jobsByAccount)) {
          for (const job of jobs) {
            if (
              job.status === 'running' ||
              job.status === 'paused' ||
              job.status === 'flood_wait'
            ) {
              job.status = 'stopped';
              job.currentRecipientName = null;
              job.floodWaitSeconds = 0;
              if (!job.finishedAt) job.finishedAt = Date.now();
              mutated = true;
            }
          }
        }
        if (mutated) {
          this.flushSync();
        }
      }
    } catch (err) {
      console.error('[JobStore] Failed to load persisted jobs:', err);
    }
  }

  private flushSync() {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const tmpPath = `${JOBS_FILE}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(this.data), 'utf-8');
      fs.renameSync(tmpPath, JOBS_FILE);
    } catch (err) {
      console.error('[JobStore] Failed to persist jobs:', err);
    }
  }

  private scheduleSave(immediate = false) {
    if (immediate) {
      if (this.saveTimer) {
        clearTimeout(this.saveTimer);
        this.saveTimer = null;
      }
      this.flushSync();
      return;
    }
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flushSync();
    }, 1500);
    this.saveTimer.unref?.();
  }

  upsertJob(job: ForwardingJobState, immediate = false) {
    const accountId = job.accountId;
    if (!this.data.jobsByAccount[accountId]) {
      this.data.jobsByAccount[accountId] = [];
    }
    const list = this.data.jobsByAccount[accountId];
    const idx = list.findIndex((j) => j.id === job.id);
    if (idx >= 0) {
      list[idx] = job;
    } else {
      list.unshift(job);
      if (list.length > MAX_JOBS_PER_ACCOUNT) {
        list.length = MAX_JOBS_PER_ACCOUNT;
      }
    }
    this.scheduleSave(immediate);
  }

  getJobsForAccount(accountId: string): ForwardingJobState[] {
    return this.data.jobsByAccount[accountId] || [];
  }

  getJobById(accountId: string, jobId: string): ForwardingJobState | null {
    const list = this.data.jobsByAccount[accountId] || [];
    return list.find((j) => j.id === jobId) || null;
  }

  getDeliveredUserIdsForPost(
    accountId: string,
    sourceChannelId: string,
    primaryMessageId: number
  ): Set<string> {
    const delivered = new Set<string>();
    const list = this.data.jobsByAccount[accountId] || [];
    for (const job of list) {
      if (
        job.sourceChannelId === sourceChannelId &&
        Array.isArray(job.messageIds) &&
        job.messageIds.includes(primaryMessageId)
      ) {
        for (const entry of job.logs) {
          if (entry.status === 'sent' || entry.status === 'already_sent') {
            delivered.add(entry.userId);
          }
        }
      }
    }
    return delivered;
  }

  toSummary(job: ForwardingJobState): ForwardingJobSummary {
    const doneCount = job.sent + (job.alreadySent || 0);
    const remaining = Math.max(0, job.total - doneCount);
    return {
      id: job.id,
      accountId: job.accountId,
      sourceChannelId: job.sourceChannelId,
      sourceChannelTitle: job.sourceChannelTitle,
      sourceChannelUsername: job.sourceChannelUsername,
      messageIds: job.messageIds,
      postTextSnippet: job.postTextSnippet,
      status: job.status,
      total: job.total,
      sent: job.sent,
      alreadySent: job.alreadySent || 0,
      failed: job.failed,
      skipped: job.skipped,
      remaining,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      delaySeconds: job.delaySeconds,
      targetDurationHours: job.targetDurationHours,
      dropAuthor: job.dropAuthor,
      silent: job.silent,
    };
  }
}

export const jobStore = new JobStore();
