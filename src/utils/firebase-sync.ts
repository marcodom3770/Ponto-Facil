import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  FieldValue,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  BancoDeHorasBaselineConfig,
  PunchRecord,
  WorkScheduleConfig,
} from './punch-rules';
import { ScheduledPunchJob } from './auto-scheduler';
import { OverlayReminderConfig } from './overlay-status';

export function sanitizeFirestoreDocId(rawId: string, fallbackPrefix = 'item'): string {
  const cleaned = String(rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  if (cleaned.length >= 1) return cleaned;
  return `${fallbackPrefix}_${Date.now()}`;
}

export function clampString(val: unknown, maxLen: number, fallback = ''): string {
  const s = typeof val === 'string' ? val.trim() : fallback;
  return s.slice(0, maxLen);
}

export function normalizeHHMM(val: unknown, fallback = '08:00'): string {
  const s = typeof val === 'string' ? val.trim() : '';
  return /^[0-9]{2}:[0-9]{2}$/.test(s) ? s : fallback;
}

export function normalizePunchTime(val: unknown, fallbackShort = '08:00'): string {
  const s = typeof val === 'string' ? val.trim() : '';
  if (/^[0-9]{2}:[0-9]{2}(:[0-9]{2})?$/.test(s)) return s;
  return normalizeHHMM(fallbackShort);
}

export function normalizeRawDate(val: unknown): string {
  const s = typeof val === 'string' ? val.trim() : '';
  if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s)) return s;
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface UserSettingsSyncInput {
  workSchedule: WorkScheduleConfig;
  bancoBaseline: BancoDeHorasBaselineConfig;
  autoLunchReturnEnabled: boolean;
  autoLunchReturnMode: 'real' | 'simulado';
  overlayReminderConfig: OverlayReminderConfig;
  themeColor: string;
  isDarkMode: boolean;
}

export function buildUserSettingsUpdateFields(input: UserSettingsSyncInput): {
  workDays: number[];
  workStart: string;
  workEnd: string;
  lunchDurationMinutes: number;
  cltToleranceEnabled: boolean;
  baselineInitialMinutes: number;
  baselineStartDateRaw: string;
  autoLunchReturnEnabled: boolean;
  autoLunchReturnMode: 'real' | 'simulado';
  autoOpenOverlay: boolean;
  workloadAlertEnabled: boolean;
  hourlyBankReminderEnabled: boolean;
  themeColor: string;
  isDarkMode: boolean;
} {
  const uniqueDays = Array.from(
    new Set(
      (input.workSchedule.workDays || [])
        .map((n) => Math.trunc(Number(n)))
        .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
    )
  ).slice(0, 7);

  const lunchDuration = Math.min(
    240,
    Math.max(15, Math.trunc(Number(input.workSchedule.lunchDurationMinutes) || 60))
  );
  const baselineInit = Math.min(
    60000,
    Math.max(-60000, Math.trunc(Number(input.bancoBaseline.initialMinutes) || 0))
  );
  const rawBaselineDate = clampString(input.bancoBaseline.startDateRaw, 10);
  const validBaselineDate = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(rawBaselineDate)
    ? rawBaselineDate
    : '';

  return {
    workDays: uniqueDays,
    workStart: normalizeHHMM(input.workSchedule.workStart, '08:00'),
    workEnd: normalizeHHMM(input.workSchedule.workEnd, '17:48'),
    lunchDurationMinutes: lunchDuration,
    cltToleranceEnabled: Boolean(input.workSchedule.cltToleranceEnabled),
    baselineInitialMinutes: baselineInit,
    baselineStartDateRaw: validBaselineDate,
    autoLunchReturnEnabled: Boolean(input.autoLunchReturnEnabled),
    autoLunchReturnMode: input.autoLunchReturnMode === 'simulado' ? 'simulado' : 'real',
    autoOpenOverlay: Boolean(input.overlayReminderConfig.autoOpenOverlay),
    workloadAlertEnabled: Boolean(input.overlayReminderConfig.workloadAlertEnabled),
    hourlyBankReminderEnabled: Boolean(input.overlayReminderConfig.hourlyBankReminderEnabled),
    themeColor: clampString(input.themeColor, 24, 'yellow') || 'yellow',
    isDarkMode: Boolean(input.isDarkMode),
  };
}

export function buildPunchEntryFields(
  punch: PunchRecord,
  ownerUid: string
): {
  ownerUid: string;
  id: string;
  time: string;
  shortTime: string;
  dateStr: string;
  rawDate: string;
  isLunch: boolean;
  type: PunchRecord['type'];
  status: PunchRecord['status'];
  note?: string;
} {
  const safeUid = sanitizeFirestoreDocId(ownerUid, 'user');
  const safeId = sanitizeFirestoreDocId(punch.id, 'punch');
  const shortTime = normalizeHHMM(punch.shortTime || punch.time?.slice(0, 5), '08:00');
  const time = normalizePunchTime(punch.time, shortTime);
  const rawDate = normalizeRawDate(punch.rawDate);
  const dateStr = clampString(punch.dateStr || rawDate, 64, rawDate) || rawDate;
  const allowedTypes: PunchRecord['type'][] = [
    'entrada',
    'almoco_ida',
    'almoco_volta',
    'saida',
    'avulso',
  ];
  const allowedStatuses: PunchRecord['status'][] = ['confirmado', 'simulado', 'falha'];

  const out: {
    ownerUid: string;
    id: string;
    time: string;
    shortTime: string;
    dateStr: string;
    rawDate: string;
    isLunch: boolean;
    type: PunchRecord['type'];
    status: PunchRecord['status'];
    note?: string;
  } = {
    ownerUid: safeUid,
    id: safeId,
    time,
    shortTime,
    dateStr,
    rawDate,
    isLunch: Boolean(punch.isLunch),
    type: allowedTypes.includes(punch.type) ? punch.type : 'avulso',
    status: allowedStatuses.includes(punch.status) ? punch.status : 'confirmado',
  };

  if (typeof punch.note === 'string' && punch.note.trim().length > 0) {
    out.note = clampString(punch.note, 240);
  }
  return out;
}

export function buildScheduledJobFields(
  job: ScheduledPunchJob,
  ownerUid: string
): {
  ownerUid: string;
  id: string;
  targetTime: string;
  label?: string;
  punchMode: 'real' | 'simulado';
  recurrence: 'once' | 'daily';
  enabled: boolean;
  targetEpoch: number;
  lastRunDateRaw?: string;
  status: ScheduledPunchJob['status'];
  lastError?: string;
  executedAt?: string;
} {
  const safeUid = sanitizeFirestoreDocId(ownerUid, 'user');
  const safeId = sanitizeFirestoreDocId(job.id, 'job');
  const allowedStatuses: ScheduledPunchJob['status'][] = [
    'pending',
    'running',
    'completed',
    'failed',
  ];

  const out: {
    ownerUid: string;
    id: string;
    targetTime: string;
    label?: string;
    punchMode: 'real' | 'simulado';
    recurrence: 'once' | 'daily';
    enabled: boolean;
    targetEpoch: number;
    lastRunDateRaw?: string;
    status: ScheduledPunchJob['status'];
    lastError?: string;
    executedAt?: string;
  } = {
    ownerUid: safeUid,
    id: safeId,
    targetTime: normalizeHHMM(job.targetTime, '08:00'),
    punchMode: job.punchMode === 'simulado' ? 'simulado' : 'real',
    recurrence: job.recurrence === 'daily' ? 'daily' : 'once',
    enabled: Boolean(job.enabled),
    targetEpoch: Math.max(0, Number(job.targetEpoch) || 0),
    status: allowedStatuses.includes(job.status) ? job.status : 'pending',
  };

  if (typeof job.label === 'string' && job.label.trim()) {
    out.label = clampString(job.label, 60);
  }
  if (typeof job.lastRunDateRaw === 'string' && job.lastRunDateRaw.trim()) {
    out.lastRunDateRaw = clampString(job.lastRunDateRaw, 10);
  }
  if (typeof job.lastError === 'string' && job.lastError.trim()) {
    out.lastError = clampString(job.lastError, 240);
  }
  if (typeof job.executedAt === 'string' && job.executedAt.trim()) {
    out.executedAt = clampString(job.executedAt, 64);
  }
  return out;
}

export function mergeRemotePunchesWithLocal(
  localPunches: PunchRecord[],
  remotePunches: PunchRecord[]
): PunchRecord[] {
  const map = new Map<string, PunchRecord>();
  const makeKey = (p: PunchRecord) => `${p.rawDate || p.dateStr}|${p.shortTime}|${p.status}`;

  for (const r of remotePunches) {
    map.set(makeKey(r), r);
  }
  for (const l of localPunches) {
    const key = makeKey(l);
    if (!map.has(key)) {
      map.set(key, l);
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    const da = a.rawDate || '';
    const dbDate = b.rawDate || '';
    if (da !== dbDate) return dbDate.localeCompare(da);
    return (a.shortTime || '').localeCompare(b.shortTime || '');
  });
}

export function mergeRemoteJobsWithLocal(
  localJobs: ScheduledPunchJob[],
  remoteJobs: ScheduledPunchJob[]
): ScheduledPunchJob[] {
  const byId = new Map<string, ScheduledPunchJob>();
  for (const j of localJobs) {
    byId.set(sanitizeFirestoreDocId(j.id, 'job'), j);
  }
  for (const r of remoteJobs) {
    byId.set(sanitizeFirestoreDocId(r.id, 'job'), r);
  }
  return Array.from(byId.values()).sort((a, b) => a.targetTime.localeCompare(b.targetTime));
}

export async function ensureUserRootDocuments(params: {
  uid: string;
  email: string | null;
  displayName: string | null;
  portalUser: string;
  settings: UserSettingsSyncInput;
}): Promise<void> {
  const safeUid = sanitizeFirestoreDocId(params.uid, 'user');
  const userPath = `users/${safeUid}`;
  const userRef = doc(db, 'users', safeUid);
  const updateFields = buildUserSettingsUpdateFields(params.settings);

  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      const createPayload: Record<string, unknown | FieldValue> = {
        ownerUid: safeUid,
        ...updateFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(userRef, createPayload);
    } else {
      await updateDoc(userRef, {
        ...updateFields,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userPath);
  }

  const privatePath = `users/${safeUid}/private/info`;
  const privateRef = doc(db, 'users', safeUid, 'private', 'info');
  const privateFields: Record<string, string> = {};
  if (params.email) privateFields.email = clampString(params.email, 160);
  if (params.displayName) privateFields.displayName = clampString(params.displayName, 120);
  if (params.portalUser) privateFields.portalUser = clampString(params.portalUser, 64);

  try {
    const privSnap = await getDoc(privateRef);
    if (!privSnap.exists()) {
      await setDoc(privateRef, {
        ownerUid: safeUid,
        ...privateFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(privateRef, {
        ...privateFields,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, privatePath);
  }
}

export async function syncSettingsToFirestore(
  uid: string,
  settings: UserSettingsSyncInput
): Promise<void> {
  const safeUid = sanitizeFirestoreDocId(uid, 'user');
  const path = `users/${safeUid}`;
  const ref = doc(db, 'users', safeUid);
  const fields = buildUserSettingsUpdateFields(settings);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerUid: safeUid,
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...fields,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function upsertPunchToFirestore(uid: string, punch: PunchRecord): Promise<void> {
  const safeUid = sanitizeFirestoreDocId(uid, 'user');
  const fields = buildPunchEntryFields(punch, safeUid);
  const path = `users/${safeUid}/punches/${fields.id}`;
  const ref = doc(db, 'users', safeUid, 'punches', fields.id);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const { ownerUid: _u, id: _i, ...modifiable } = fields;
      await updateDoc(ref, {
        ...modifiable,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deletePunchFromFirestore(uid: string, punchId: string): Promise<void> {
  const safeUid = sanitizeFirestoreDocId(uid, 'user');
  const safeId = sanitizeFirestoreDocId(punchId, 'punch');
  const path = `users/${safeUid}/punches/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', safeUid, 'punches', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function syncPunchesBatchToFirestore(
  uid: string,
  punches: PunchRecord[]
): Promise<void> {
  const safeUid = sanitizeFirestoreDocId(uid, 'user');
  const colPath = `users/${safeUid}/punches`;
  try {
    const existingSnap = await getDocs(collection(db, 'users', safeUid, 'punches'));
    const existingIds = new Set(existingSnap.docs.map((d) => d.id));

    const batch = writeBatch(db);
    let ops = 0;
    for (const punch of punches.slice(0, 400)) {
      const fields = buildPunchEntryFields(punch, safeUid);
      const ref = doc(db, 'users', safeUid, 'punches', fields.id);
      if (!existingIds.has(fields.id)) {
        batch.set(ref, {
          ...fields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        ops++;
      }
    }
    if (ops > 0) {
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, colPath);
  }
}

export async function upsertScheduledJobToFirestore(
  uid: string,
  job: ScheduledPunchJob
): Promise<void> {
  const safeUid = sanitizeFirestoreDocId(uid, 'user');
  const fields = buildScheduledJobFields(job, safeUid);
  const path = `users/${safeUid}/scheduledJobs/${fields.id}`;
  const ref = doc(db, 'users', safeUid, 'scheduledJobs', fields.id);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const { ownerUid: _u, id: _i, ...modifiable } = fields;
      await updateDoc(ref, {
        ...modifiable,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteScheduledJobFromFirestore(uid: string, jobId: string): Promise<void> {
  const safeUid = sanitizeFirestoreDocId(uid, 'user');
  const safeId = sanitizeFirestoreDocId(jobId, 'job');
  const path = `users/${safeUid}/scheduledJobs/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', safeUid, 'scheduledJobs', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function subscribeUserFirestoreData(params: {
  uid: string;
  onSettings: (data: Partial<UserSettingsSyncInput>) => void;
  onPunches: (punches: PunchRecord[]) => void;
  onJobs: (jobs: ScheduledPunchJob[]) => void;
  onError?: (err: Error) => void;
}): () => void {
  const safeUid = sanitizeFirestoreDocId(params.uid, 'user');
  const forwardError = (error: unknown, op: OperationType, path: string) => {
    try {
      handleFirestoreError(error, op, path);
    } catch (err) {
      if (params.onError && err instanceof Error) {
        params.onError(err);
        return;
      }
      throw err;
    }
  };

  const userPath = `users/${safeUid}`;
  const unsubUser = onSnapshot(
    doc(db, 'users', safeUid),
    (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      const parsed: Partial<UserSettingsSyncInput> = {};
      if (Array.isArray(data.workDays) && typeof data.workStart === 'string' && typeof data.workEnd === 'string') {
        parsed.workSchedule = {
          workDays: data.workDays.filter((n: unknown): n is number => typeof n === 'number'),
          workStart: data.workStart,
          workEnd: data.workEnd,
          lunchDurationMinutes:
            typeof data.lunchDurationMinutes === 'number' ? data.lunchDurationMinutes : 60,
          cltToleranceEnabled: Boolean(data.cltToleranceEnabled),
        };
      }
      if (typeof data.baselineInitialMinutes === 'number') {
        parsed.bancoBaseline = {
          initialMinutes: data.baselineInitialMinutes,
          startDateRaw: typeof data.baselineStartDateRaw === 'string' ? data.baselineStartDateRaw : '',
        };
      }
      if (typeof data.autoLunchReturnEnabled === 'boolean') {
        parsed.autoLunchReturnEnabled = data.autoLunchReturnEnabled;
      }
      if (data.autoLunchReturnMode === 'real' || data.autoLunchReturnMode === 'simulado') {
        parsed.autoLunchReturnMode = data.autoLunchReturnMode;
      }
      params.onSettings(parsed);
    },
    (error) => {
      forwardError(error, OperationType.GET, userPath);
    }
  );

  const punchesPath = `users/${safeUid}/punches`;
  const unsubPunches = onSnapshot(
    collection(db, 'users', safeUid, 'punches'),
    (snap) => {
      const list: PunchRecord[] = snap.docs.map((d) => {
        const raw = d.data();
        return {
          id: String(raw.id || d.id),
          time: String(raw.time || ''),
          shortTime: String(raw.shortTime || ''),
          dateStr: String(raw.dateStr || ''),
          rawDate: String(raw.rawDate || ''),
          isLunch: Boolean(raw.isLunch),
          type: raw.type as PunchRecord['type'],
          status: raw.status as PunchRecord['status'],
          ...(typeof raw.note === 'string' ? { note: raw.note } : {}),
        };
      });
      params.onPunches(list);
    },
    (error) => {
      forwardError(error, OperationType.LIST, punchesPath);
    }
  );

  const jobsPath = `users/${safeUid}/scheduledJobs`;
  const unsubJobs = onSnapshot(
    collection(db, 'users', safeUid, 'scheduledJobs'),
    (snap) => {
      const list: ScheduledPunchJob[] = snap.docs.map((d) => {
        const raw = d.data();
        const rawStatus = String(raw.status || 'pending');
        const status: ScheduledPunchJob['status'] =
          rawStatus === 'running' || rawStatus === 'completed' || rawStatus === 'failed'
            ? rawStatus
            : 'pending';
        return {
          id: String(raw.id || d.id),
          targetTime: String(raw.targetTime || '08:00'),
          ...(typeof raw.label === 'string' ? { label: raw.label } : {}),
          punchMode: raw.punchMode === 'simulado' ? 'simulado' : 'real',
          recurrence: raw.recurrence === 'daily' ? 'daily' : 'once',
          enabled: Boolean(raw.enabled),
          targetEpoch: Number(raw.targetEpoch || 0),
          ...(typeof raw.lastRunDateRaw === 'string' ? { lastRunDateRaw: raw.lastRunDateRaw } : {}),
          status,
          ...(typeof raw.lastError === 'string' ? { lastError: raw.lastError } : {}),
          ...(typeof raw.executedAt === 'string' ? { executedAt: raw.executedAt } : {}),
        };
      });
      params.onJobs(list);
    },
    (error) => {
      forwardError(error, OperationType.LIST, jobsPath);
    }
  );

  return () => {
    unsubUser();
    unsubPunches();
    unsubJobs();
  };
}

export function formatFirebaseAuthErrorMessage(
  err: unknown,
  hostname?: string
): string {
  const code = (err as { code?: string })?.code || '';
  const msg = err instanceof Error ? err.message : String(err || '');

  if (code === 'auth/unauthorized-domain' || msg.includes('auth/unauthorized-domain')) {
    const host =
      hostname ||
      (typeof window !== 'undefined' && window.location?.hostname
        ? window.location.hostname
        : 'seu-dominio');
    return `Domínio "${host}" ainda não autorizado no Firebase Authentication. No Firebase Console (Authentication → Configurações → Domínios autorizados), adicione "${host}".`;
  }

  if (code === 'auth/popup-blocked' || msg.includes('auth/popup-blocked')) {
    return 'O navegador bloqueou a janela de login do Google. Permita pop-ups para este site e tente novamente.';
  }

  return err instanceof Error && err.message
    ? err.message
    : 'Não foi possível entrar com sua conta Google.';
}

