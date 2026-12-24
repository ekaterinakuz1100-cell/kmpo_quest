export interface RuntimeState {
  dbOnline: boolean;
  dbOfflineSince: string | null;
  lastDbError: string | null;
  lastSyncAt: string | null;
  lastSyncSource: string | null;
  lastSyncConflicts: number;
  lastCleanupAt: string | null;
  startedAt: string;
}

export const runtime: RuntimeState = {
  dbOnline: false,
  dbOfflineSince: null,
  lastDbError: null,
  lastSyncAt: null,
  lastSyncSource: null,
  lastSyncConflicts: 0,
  lastCleanupAt: null,
  startedAt: new Date().toISOString(),
};
