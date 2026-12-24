export interface EventInfo {
  id: string;
  title: string;
  eventAt: string | null;
  nextEventAt: string | null;
  isActive: boolean;
  updatedAt?: string;
}

export interface Station {
  id: string;
  slug: string;
  name: string;
  type: 'CODE' | 'LINK' | string;
  description: string;
  sortOrder: number;
  icon: string;
  linkUrl: string | null;
}

export interface Program {
  id: string;
  directionId: string;
  code: string;
  title: string;
  qualification: string;
  extraQualification: string | null;
  duration9: string | null;
  budget9: number | null;
  paid9: number | null;
  duration11: string | null;
  budget11: number | null;
  paid11: number | null;
  price: number | null;
  sortOrder: number;
  isActive: boolean;
}

export interface Direction {
  id: string;
  slug: string;
  title: string;
  description: string;
  color: string;
  sortOrder: number;
  programs: Program[];
}

export interface ScheduleContent {
  id: string;
  title: string;
  caption: string;
  text: string;
  imageUrl: string;
  updatedAt?: string;
}

export interface MerchBlock {
  eyebrow: string;
  title: string;
  subtitle: string;
  rules: string[];
  prizeNote: string;
}

export interface FeedbackBlock {
  eyebrow: string;
  title: string;
  text: string;
  buttonLabel: string;
  link: string;
  note: string;
}

export interface Content {
  event: EventInfo;
  stations: Station[];
  directions: Direction[];
  schedule: ScheduleContent;
  merch: MerchBlock;
  feedback: FeedbackBlock;
}

export interface ParticipantSession {
  id: string;
  code: string;
  createdAt: string;
  expiresAt: string;
  isActive: boolean;
}

export interface ProgressEntry {
  stationId: string;
  completedAt: string;
  method: string;
  codeUsed: string | null;
}

export interface ParticipantState {
  session: ParticipantSession;
  progress: ProgressEntry[];
  completedCount: number;
  totalStations: number;
  completedAll: boolean;
  event: EventInfo;
  created?: boolean;
}

export interface CompleteResponse {
  success: boolean;
  alreadyCompleted: boolean;
  stationId: string;
  stationName: string;
  state: ParticipantState;
}

export interface LinkCompleteResponse {
  success: boolean;
  alreadyCompleted: boolean;
  stationId: string;
  stationName: string;
  linkUrl: string;
  state: ParticipantState;
}

export interface HealthInfo {
  ok: boolean;
  db: 'online' | 'offline' | string;
  dataSource: 'database' | 'archive' | string;
  lastSyncAt: string | null;
  lastSyncSource: string | null;
  lastSyncConflicts: number;
  lastCleanupAt: string | null;
  startedAt: string;
  syncInProgress: boolean;
  time: string;
}

export interface StaffUser {
  id: string;
  accessCode?: string;
  role: 'ADMIN' | 'TEACHER';
  label: string | null;
  isActive: boolean;
  createdBy?: string | null;
  createdAt: string;
}

export interface StaffCode {
  id: string;
  code: string;
  stationId: string;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  isUsed: boolean;
  usedBySession: string | null;
  useCount: number;
  station?: Station | null;
  qrDataUrl?: string;
}

export interface StationStat {
  id: string;
  slug: string;
  name: string;
  type: string;
  completed: number;
  enteredCodes: number;
  uniqueCodesUsed: number;
  percent: number;
}

export interface DashboardStats {
  generatedAt: string;
  eventTitle: string;
  registered: number;
  completedAll: number;
  conversionPercent: number;
  totalCompletions: number;
  activeCodes: number;
  appOpens: number;
  failedCodeAttempts: number;
  stations: StationStat[];
}
