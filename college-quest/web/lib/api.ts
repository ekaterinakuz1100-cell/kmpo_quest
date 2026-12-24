import type {
  CompleteResponse,
  Content,
  DashboardStats,
  FeedbackBlock,
  HealthInfo,
  LinkCompleteResponse,
  MerchBlock,
  ParticipantState,
  ScheduleContent,
  StaffCode,
  StaffUser,
  Station,
  StationStat,
} from './types';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown> | null,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const DEVICE_KEY = 'cq_device_id';

export function getDeviceId(): string {
  if (typeof window === 'undefined') return '';
  try {
    let id = window.localStorage.getItem(DEVICE_KEY);
    if (!id || !/^[A-Za-z0-9_-]{8,80}$/.test(id)) {
      id = typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
      window.localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return '';
  }
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('Accept', 'application/json');
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const deviceId = getDeviceId();
  if (deviceId) headers.set('X-Device-Id', deviceId);

  let response: Response;
  try {
    response = await fetch(path, {
      ...options,
      headers,
      credentials: 'include',
      cache: 'no-store',
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Не удалось связаться с сервером. Проверьте подключение и попробуйте ещё раз.');
  }

  let data: any = null;
  const contentType = response.headers.get('content-type') || '';
  if (response.status !== 204 && contentType.includes('application/json')) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    throw new ApiError(
      response.status,
      data?.error || 'REQUEST_FAILED',
      data?.message || 'Не удалось выполнить запрос. Попробуйте ещё раз.',
      data?.details || null,
    );
  }
  return data as T;
}

export function isApiError(error: unknown, code?: string): error is ApiError {
  return error instanceof ApiError && (!code || error.code === code);
}

export const api = {
  getContent: () => apiFetch<Content>('/api/content'),
  getHealth: () => apiFetch<HealthInfo>('/api/health'),

  getMe: () => apiFetch<ParticipantState>('/api/participant/me'),
  createSession: () => apiFetch<ParticipantState>('/api/participant/session', { method: 'POST', body: '{}' }),
  loginParticipant: (code: string) =>
    apiFetch<ParticipantState>('/api/participant/login', {
      method: 'POST',
      body: JSON.stringify({ code, deviceId: getDeviceId() || undefined }),
    }),
  completeCode: (code: string, method: 'qr' | 'manual') =>
    apiFetch<CompleteResponse>('/api/participant/complete', {
      method: 'POST',
      body: JSON.stringify({ code, method }),
    }),
  completeLink: (slug: string) =>
    apiFetch<LinkCompleteResponse>('/api/participant/complete-link', {
      method: 'POST',
      body: JSON.stringify({ slug }),
      keepalive: true,
    }),
  appOpen: async (): Promise<void> => {
    try {
      await apiFetch<void>('/api/participant/app-open', { method: 'POST', body: '{}', keepalive: true });
    } catch {
      // телеметрия не должна мешать работе приложения
    }
  },

  staffLogin: (code: string) =>
    apiFetch<{ user: StaffUser; expiresAt: string }>('/api/staff/login', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  staffLogout: () => apiFetch<{ ok: boolean }>('/api/staff/logout', { method: 'POST', body: '{}' }),
  staffMe: () => apiFetch<{ user: StaffUser }>('/api/staff/me'),
  staffStations: () => apiFetch<{ stations: Station[] }>('/api/staff/stations'),
  staffCodes: () => apiFetch<{ codes: StaffCode[]; ttlMinutes: number }>('/api/staff/codes'),
  staffCreateCode: (stationId: string) =>
    apiFetch<StaffCode>('/api/staff/codes', { method: 'POST', body: JSON.stringify({ stationId }) }),
  staffParticipant: (code: string) =>
    apiFetch<ParticipantState>(`/api/staff/participants/${encodeURIComponent(code)}`),
  staffStats: () => apiFetch<DashboardStats>('/api/staff/stats'),

  adminContent: () => apiFetch<Content>('/api/admin/content'),
  adminStaff: () => apiFetch<{ users: StaffUser[] }>('/api/admin/staff'),
  adminCreateTeacher: (label: string | null) =>
    apiFetch<{ user: StaffUser }>('/api/admin/staff', { method: 'POST', body: JSON.stringify({ label }) }),
  adminUpdateStaff: (id: string, patch: { isActive?: boolean; label?: string | null }) =>
    apiFetch<{ user: StaffUser }>(`/api/admin/staff/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  adminUpdateDirection: (id: string, body: { title: string; description: string }) =>
    apiFetch<{ direction: unknown }>(`/api/admin/directions/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  adminCreateProgram: (body: Record<string, unknown>) =>
    apiFetch<{ program: unknown }>('/api/admin/programs', { method: 'POST', body: JSON.stringify(body) }),
  adminUpdateProgram: (id: string, body: Record<string, unknown>) =>
    apiFetch<{ program: unknown }>(`/api/admin/programs/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  adminDeleteProgram: (id: string) => apiFetch<{ ok: boolean }>(`/api/admin/programs/${id}`, { method: 'DELETE' }),
  adminUpdateSchedule: (body: Pick<ScheduleContent, 'title' | 'caption' | 'text' | 'imageUrl'>) =>
    apiFetch<{ schedule: ScheduleContent }>('/api/admin/schedule', { method: 'PUT', body: JSON.stringify(body) }),
  adminUploadSchedule: (file: File) => {
    const form = new FormData();
    form.append('image', file);
    return apiFetch<{ url: string; size: number }>('/api/admin/uploads/schedule', { method: 'POST', body: form });
  },
  adminUpdateBlock: (key: 'merch' | 'feedback', data: MerchBlock | FeedbackBlock) =>
    apiFetch<{ block: unknown }>(`/api/admin/content/${key}`, { method: 'PUT', body: JSON.stringify(data) }),
  adminUpdateEvent: (body: { title: string; eventAt: string | null; nextEventAt: string | null; isActive: boolean }) =>
    apiFetch<{ event: Content['event']; updatedSessionCount: number }>('/api/admin/event', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  adminSync: () => apiFetch<{ sync: unknown; dbOnline: boolean }>('/api/admin/sync', { method: 'POST', body: '{}' }),
};

export interface ExportResult {
  filename: string;
  bytes: number;
}

/** Скачивает Excel-выгрузку через fetch, чтобы показать понятную ошибку при 401/403/500. */
export async function downloadAnalyticsExport(): Promise<ExportResult> {
  let response: Response;
  try {
    response = await fetch('/api/admin/export.xlsx', { credentials: 'include', cache: 'no-store' });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Не удалось скачать файл. Проверьте подключение.');
  }
  if (!response.ok) {
    let data: any = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    throw new ApiError(response.status, data?.error || 'EXPORT_FAILED', data?.message || 'Не удалось сформировать Excel-файл');
  }
  const blob = await response.blob();
  const disposition = response.headers.get('content-disposition') || '';
  const match = disposition.match(/filename="?([^";]+)"?/i);
  const filename = match?.[1] || 'college-quest-analytics.xlsx';
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { filename, bytes: blob.size };
}

export function getErrorMessage(error: unknown, fallback = 'Что-то пошло не так. Попробуйте ещё раз.'): string {
  if (error instanceof ApiError) {
    if (error.code === 'NETWORK_ERROR') return error.message;
    return error.message || fallback;
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
