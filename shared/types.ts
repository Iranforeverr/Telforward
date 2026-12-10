export type AuthStage =
  | 'disconnected'
  | 'awaiting_code'
  | 'awaiting_password'
  | 'connected';

export interface AccountProfile {
  id: string;
  firstName: string;
  lastName: string;
  fullName: string;
  username: string | null;
  phone: string | null;
}

export interface PrivateChatDialog {
  id: string;
  fullName: string;
  username: string | null;
  phone: string | null;
  isBot: boolean;
  isDeleted: boolean;
  isContact: boolean;
  isMutualContact: boolean;
  isArchived: boolean;
  lastMessageDate: number;
  lastMessagePreview: string;
}

export interface PrivateChatsBatchResponse {
  chats: PrivateChatDialog[];
  hasMore: boolean;
  scannedDialogs: number;
  phase: 'main' | 'archived' | 'done';
}

export interface ChannelSummary {
  id: string;
  title: string;
  username: string | null;
  participantsCount: number | null;
}

export type MediaKind =
  | 'none'
  | 'photo'
  | 'video'
  | 'document'
  | 'audio'
  | 'voice'
  | 'sticker'
  | 'poll'
  | 'webpage'
  | 'other';

export interface ChannelMessagePreview {
  sourceKey: string;
  channelId: string;
  channelTitle: string;
  channelUsername: string | null;
  messageId: number;
  albumMessageIds: number[];
  isAlbum: boolean;
  text: string;
  mediaKind: MediaKind;
  date: number;
  views: number | null;
  noforwards: boolean;
}

export type JobStatus =
  | 'idle'
  | 'running'
  | 'paused'
  | 'flood_wait'
  | 'completed'
  | 'stopped';

export type DeliveryStatus = 'pending' | 'sent' | 'failed' | 'skipped';

export interface ForwardingLogEntry {
  userId: string;
  fullName: string;
  username: string | null;
  status: DeliveryStatus;
  timestamp: number;
  error?: string;
}

export interface ForwardingJobState {
  id: string;
  status: JobStatus;
  total: number;
  sent: number;
  failed: number;
  skipped: number;
  currentRecipientName: string | null;
  floodWaitSeconds: number;
  startedAt: number | null;
  finishedAt: number | null;
  delaySeconds: number;
  targetDurationHours: number | null;
  dropAuthor: boolean;
  silent: boolean;
  logs: ForwardingLogEntry[];
}
