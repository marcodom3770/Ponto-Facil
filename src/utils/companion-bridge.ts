import { formatMinutesToHours } from './punch-rules';

export type CompanionOverlayMode = 'detailed' | 'simplified';
export type CompanionAutoSyncStatus = 'standby' | 'active_1m' | 'stopped_after_exit';

export const COMPANION_AUTO_SYNC_INTERVAL_MS = 60_000;
const MAX_PASSIVE_WORK_PROJECTION_MINUTES = 12 * 60;

export interface CompanionThemePayload {
  themeColor: string;
  themeName: string;
  accentHex: string;
  accentFgHex: string;
  bgHex: string;
  surfaceHex: string;
  surfaceMutedHex: string;
  textHex: string;
  textSecondaryHex: string;
  isDarkMode: boolean;
  backgroundStyle: string;
  radiusStyle: 'sharp' | 'balanced' | 'soft';
  backdropSpeed: 'slow' | 'normal' | 'fast';
}

export const DEFAULT_COMPANION_THEME: CompanionThemePayload = {
  themeColor: 'yellow',
  themeName: 'Amarelo',
  accentHex: '#facc15',
  accentFgHex: '#09090b',
  bgHex: '#07090d',
  surfaceHex: '#11141c',
  surfaceMutedHex: '#181d28',
  textHex: '#f8fafc',
  textSecondaryHex: '#cbd5e1',
  isDarkMode: true,
  backgroundStyle: 'constellation',
  radiusStyle: 'balanced',
  backdropSpeed: 'normal',
};

export interface CompanionStatePayload {
  code: string;
  webAppUrl: string;
  hasFirstPunchToday: boolean;
  lunchActive: boolean;
  lunchStartEpoch: number | null;
  lunchTargetEpoch: number | null;
  expectedLunchEndStr: string;
  overlayMode: CompanionOverlayMode;
  workedText: string;
  workedMinutes: number;
  expectedMinutes: number;
  remainingWorkMinutes: number;
  remainingWorkText: string;
  predictedExitStr: string;
  workloadPercent: number;
  workloadReached: boolean;
  workloadTargetEpoch: number | null;
  shiftActiveNow: boolean;
  hourlyBankReminderEnabled: boolean;
  nextHourlyBankEpoch: number | null;
  bankText: string;
  nextPunchLabel: string;
  todayPunchesSummary: string;
  lastPunchType: string;
  lastPunchShortTime: string;
  autoOpenWebOnLunchEnd: boolean;
  suppressWebNotifications: boolean;
  theme: CompanionThemePayload;
  eventSeq: number;
  updatedAtEpoch: number;
  lastCompanionAckEpoch: number | null;
  lastCompanionDeviceLabel: string | null;
  dateRaw?: string;
  timeZone?: string;
  timezoneOffsetMinutes?: number;
  shiftEndedToday?: boolean;
  anchorEpoch?: number | null;
  anchorWorkedMinutes?: number;
  anchorLiveBankMinutes?: number;
  anchorTodayDeltaMinutes?: number;
  autoSyncStatus?: CompanionAutoSyncStatus;
  lastAutoSyncEpoch?: number | null;
  userKey?: string;
}

export const COMPANION_ACTIVE_TTL_MS = 5 * 60 * 1000;

function clampText(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

export function sanitizeHexColor(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) {
    return cleaned.toLowerCase();
  }
  if (/^#[0-9a-fA-F]{3}$/.test(cleaned)) {
    const h = cleaned.slice(1);
    return `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`.toLowerCase();
  }
  return fallback;
}

function sanitizeThemePayload(
  raw: unknown,
  existing?: CompanionThemePayload
): CompanionThemePayload {
  const base = existing || DEFAULT_COMPANION_THEME;
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;
  const radius =
    obj.radiusStyle === 'sharp' || obj.radiusStyle === 'balanced' || obj.radiusStyle === 'soft'
      ? obj.radiusStyle
      : base.radiusStyle;
  const speed =
    obj.backdropSpeed === 'slow' || obj.backdropSpeed === 'normal' || obj.backdropSpeed === 'fast'
      ? obj.backdropSpeed
      : base.backdropSpeed;

  return {
    themeColor: clampText(obj.themeColor, 24, base.themeColor),
    themeName: clampText(obj.themeName, 32, base.themeName),
    accentHex: sanitizeHexColor(obj.accentHex, base.accentHex),
    accentFgHex: sanitizeHexColor(obj.accentFgHex, base.accentFgHex),
    bgHex: sanitizeHexColor(obj.bgHex, base.bgHex),
    surfaceHex: sanitizeHexColor(obj.surfaceHex, base.surfaceHex),
    surfaceMutedHex: sanitizeHexColor(obj.surfaceMutedHex, base.surfaceMutedHex),
    textHex: sanitizeHexColor(obj.textHex, base.textHex),
    textSecondaryHex: sanitizeHexColor(obj.textSecondaryHex, base.textSecondaryHex),
    isDarkMode: typeof obj.isDarkMode === 'boolean' ? obj.isDarkMode : base.isDarkMode,
    backgroundStyle: clampText(obj.backgroundStyle, 28, base.backgroundStyle),
    radiusStyle: radius,
    backdropSpeed: speed,
  };
}

export function normalizeCompanionCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '');
  if (cleaned.length < 4 || cleaned.length > 32) return '';
  return cleaned;
}

export function generateCompanionCode(): string {
  const digits = Math.floor(100000 + Math.random() * 900000);
  return `PF-${digits}`;
}

export function sanitizeWebAppUrl(raw: unknown, fallback = 'https://pontofacil.local'): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[a-z0-9.-]+(:\d+)?(\/[^\s"'<>]*)?$/i.test(trimmed)) {
    return fallback;
  }
  return trimmed.slice(0, 240);
}

export function sanitizeOverlayMode(
  raw: unknown,
  fallback: CompanionOverlayMode = 'detailed'
): CompanionOverlayMode {
  return raw === 'simplified' ? 'simplified' : raw === 'detailed' ? 'detailed' : fallback;
}

export function computeCompanionAutoSyncStatus(
  state: Pick<
    CompanionStatePayload,
    'hasFirstPunchToday' | 'shiftEndedToday' | 'lastPunchType' | 'shiftActiveNow'
  >
): CompanionAutoSyncStatus {
  if (!state.hasFirstPunchToday) {
    return 'standby';
  }
  if (!state.shiftActiveNow && (state.shiftEndedToday || state.lastPunchType === 'saida')) {
    return 'stopped_after_exit';
  }
  return 'active_1m';
}

export function mergeCompanionState(
  existing: CompanionStatePayload | undefined,
  patch: Partial<CompanionStatePayload> & { code: string },
  options?: { preserveSyncTimestamps?: boolean; nowMs?: number }
): CompanionStatePayload {
  const nowMs = options?.nowMs ?? Date.now();
  const safeCode = normalizeCompanionCode(patch.code) || existing?.code || generateCompanionCode();
  const preserveTimestamps = Boolean(options?.preserveSyncTimestamps && existing);
  const nextSeq = preserveTimestamps ? existing!.eventSeq : (existing?.eventSeq ?? 0) + 1;

  const hasFirstPunchToday =
    typeof patch.hasFirstPunchToday === 'boolean'
      ? patch.hasFirstPunchToday
      : Boolean(existing?.hasFirstPunchToday);
  const lastPunchType = clampText(patch.lastPunchType ?? existing?.lastPunchType, 24, '');
  const shiftActiveNow =
    typeof patch.shiftActiveNow === 'boolean'
      ? patch.shiftActiveNow
      : Boolean(existing?.shiftActiveNow);

  const shiftEndedToday = hasFirstPunchToday
    ? typeof patch.shiftEndedToday === 'boolean'
      ? patch.shiftEndedToday
      : !shiftActiveNow && (lastPunchType === 'saida' || Boolean(existing?.shiftEndedToday))
    : false;

  const autoSyncStatus = computeCompanionAutoSyncStatus({
    hasFirstPunchToday,
    shiftEndedToday,
    lastPunchType,
    shiftActiveNow,
  });

  const nextUpdatedAt = preserveTimestamps
    ? existing!.updatedAtEpoch
    : typeof patch.updatedAtEpoch === 'number' && Number.isFinite(patch.updatedAtEpoch)
      ? patch.updatedAtEpoch
      : nowMs;

  const isFullStatePatch =
    typeof patch.workedMinutes === 'number' || typeof patch.hasFirstPunchToday === 'boolean';

  let nextLastAutoSyncEpoch: number | null;
  if (patch.lastAutoSyncEpoch !== undefined) {
    nextLastAutoSyncEpoch = patch.lastAutoSyncEpoch;
  } else if (preserveTimestamps || (!isFullStatePatch && existing)) {
    nextLastAutoSyncEpoch = existing?.lastAutoSyncEpoch ?? null;
  } else if (!hasFirstPunchToday) {
    nextLastAutoSyncEpoch = null;
  } else if (autoSyncStatus === 'active_1m') {
    nextLastAutoSyncEpoch = nextUpdatedAt;
  } else {
    nextLastAutoSyncEpoch = existing?.lastAutoSyncEpoch ?? nextUpdatedAt;
  }

  const nextWorkedMinutes =
    typeof patch.workedMinutes === 'number' && Number.isFinite(patch.workedMinutes)
      ? Math.max(0, Math.round(patch.workedMinutes))
      : existing?.workedMinutes ?? 0;

  return {
    code: safeCode,
    webAppUrl: sanitizeWebAppUrl(patch.webAppUrl ?? existing?.webAppUrl),
    hasFirstPunchToday,
    lunchActive: typeof patch.lunchActive === 'boolean' ? patch.lunchActive : Boolean(existing?.lunchActive),
    lunchStartEpoch:
      patch.lunchStartEpoch === null
        ? null
        : typeof patch.lunchStartEpoch === 'number' && Number.isFinite(patch.lunchStartEpoch)
          ? patch.lunchStartEpoch
          : existing?.lunchStartEpoch ?? null,
    lunchTargetEpoch:
      patch.lunchTargetEpoch === null
        ? null
        : typeof patch.lunchTargetEpoch === 'number' && Number.isFinite(patch.lunchTargetEpoch)
          ? patch.lunchTargetEpoch
          : existing?.lunchTargetEpoch ?? null,
    expectedLunchEndStr: clampText(
      patch.expectedLunchEndStr ?? existing?.expectedLunchEndStr,
      16,
      '--:--'
    ),
    overlayMode: sanitizeOverlayMode(patch.overlayMode, existing?.overlayMode ?? 'detailed'),
    workedText: clampText(patch.workedText ?? existing?.workedText, 96, '00h 00m'),
    workedMinutes: nextWorkedMinutes,
    expectedMinutes:
      typeof patch.expectedMinutes === 'number' && Number.isFinite(patch.expectedMinutes)
        ? Math.max(0, Math.round(patch.expectedMinutes))
        : existing?.expectedMinutes ?? 0,
    remainingWorkMinutes:
      typeof patch.remainingWorkMinutes === 'number' && Number.isFinite(patch.remainingWorkMinutes)
        ? Math.max(0, Math.round(patch.remainingWorkMinutes))
        : existing?.remainingWorkMinutes ?? 0,
    remainingWorkText: clampText(
      patch.remainingWorkText ?? existing?.remainingWorkText,
      64,
      'Aguardando 1ª marcação'
    ),
    predictedExitStr: clampText(patch.predictedExitStr ?? existing?.predictedExitStr, 12, '--:--'),
    workloadPercent:
      typeof patch.workloadPercent === 'number' && Number.isFinite(patch.workloadPercent)
        ? Math.min(100, Math.max(0, Math.round(patch.workloadPercent)))
        : existing?.workloadPercent ?? 0,
    workloadReached:
      typeof patch.workloadReached === 'boolean'
        ? patch.workloadReached
        : Boolean(existing?.workloadReached),
    workloadTargetEpoch:
      patch.workloadTargetEpoch === null
        ? null
        : typeof patch.workloadTargetEpoch === 'number' && Number.isFinite(patch.workloadTargetEpoch)
          ? patch.workloadTargetEpoch
          : existing?.workloadTargetEpoch ?? null,
    shiftActiveNow,
    hourlyBankReminderEnabled:
      typeof patch.hourlyBankReminderEnabled === 'boolean'
        ? patch.hourlyBankReminderEnabled
        : existing?.hourlyBankReminderEnabled ?? true,
    nextHourlyBankEpoch:
      patch.nextHourlyBankEpoch === null
        ? null
        : typeof patch.nextHourlyBankEpoch === 'number' && Number.isFinite(patch.nextHourlyBankEpoch)
          ? patch.nextHourlyBankEpoch
          : existing?.nextHourlyBankEpoch ?? null,
    bankText: clampText(patch.bankText ?? existing?.bankText, 48, '00h 00m'),
    nextPunchLabel: clampText(patch.nextPunchLabel ?? existing?.nextPunchLabel, 32, 'Entrada'),
    todayPunchesSummary: clampText(
      patch.todayPunchesSummary ?? existing?.todayPunchesSummary,
      120,
      'Sem batidas hoje'
    ),
    lastPunchType,
    lastPunchShortTime: clampText(patch.lastPunchShortTime ?? existing?.lastPunchShortTime, 12, ''),
    autoOpenWebOnLunchEnd:
      typeof patch.autoOpenWebOnLunchEnd === 'boolean'
        ? patch.autoOpenWebOnLunchEnd
        : existing?.autoOpenWebOnLunchEnd ?? true,
    suppressWebNotifications:
      typeof patch.suppressWebNotifications === 'boolean'
        ? patch.suppressWebNotifications
        : existing?.suppressWebNotifications ?? true,
    theme: sanitizeThemePayload(patch.theme, existing?.theme),
    eventSeq: nextSeq,
    updatedAtEpoch: nextUpdatedAt,
    lastCompanionAckEpoch:
      typeof patch.lastCompanionAckEpoch === 'number'
        ? patch.lastCompanionAckEpoch
        : existing?.lastCompanionAckEpoch ?? null,
    lastCompanionDeviceLabel:
      patch.lastCompanionDeviceLabel !== undefined
        ? clampText(patch.lastCompanionDeviceLabel, 64) || null
        : existing?.lastCompanionDeviceLabel ?? null,
    dateRaw: clampText(patch.dateRaw ?? existing?.dateRaw, 16, '') || undefined,
    timeZone: clampText(patch.timeZone ?? existing?.timeZone, 64, '') || undefined,
    timezoneOffsetMinutes:
      typeof patch.timezoneOffsetMinutes === 'number' && Number.isFinite(patch.timezoneOffsetMinutes)
        ? Math.trunc(patch.timezoneOffsetMinutes)
        : existing?.timezoneOffsetMinutes,
    shiftEndedToday,
    anchorEpoch:
      patch.anchorEpoch === null
        ? null
        : typeof patch.anchorEpoch === 'number' && Number.isFinite(patch.anchorEpoch)
          ? patch.anchorEpoch
          : preserveTimestamps || (!isFullStatePatch && existing)
            ? existing?.anchorEpoch ?? null
            : nextUpdatedAt,
    anchorWorkedMinutes:
      typeof patch.anchorWorkedMinutes === 'number' && Number.isFinite(patch.anchorWorkedMinutes)
        ? Math.max(0, Math.round(patch.anchorWorkedMinutes))
        : preserveTimestamps || (!isFullStatePatch && existing)
          ? existing?.anchorWorkedMinutes
          : nextWorkedMinutes,
    anchorLiveBankMinutes:
      typeof patch.anchorLiveBankMinutes === 'number' && Number.isFinite(patch.anchorLiveBankMinutes)
        ? Math.trunc(patch.anchorLiveBankMinutes)
        : existing?.anchorLiveBankMinutes,
    anchorTodayDeltaMinutes:
      typeof patch.anchorTodayDeltaMinutes === 'number' &&
      Number.isFinite(patch.anchorTodayDeltaMinutes)
        ? Math.trunc(patch.anchorTodayDeltaMinutes)
        : existing?.anchorTodayDeltaMinutes,
    autoSyncStatus,
    lastAutoSyncEpoch: nextLastAutoSyncEpoch,
    userKey: clampText(patch.userKey ?? existing?.userKey, 64, '') || undefined,
  };
}

/**
 * Resets yesterday's workday state back into silent standby when the local calendar
 * day flips, so auto-sync remains paused until today's first punch is recorded.
 */
export function rolloverCompanionStateForNewDay(
  state: CompanionStatePayload,
  newDateRaw: string,
  nowMs: number = Date.now()
): CompanionStatePayload {
  const expected = Math.max(0, state.expectedMinutes || 0);
  const workedWaitText =
    expected > 0
      ? `Aguardando 1ª marcação (Meta ${formatMinutesToHours(expected, false)})`
      : 'Aguardando marcação';

  return {
    ...state,
    dateRaw: newDateRaw,
    hasFirstPunchToday: false,
    shiftEndedToday: false,
    lunchActive: false,
    lunchStartEpoch: null,
    lunchTargetEpoch: null,
    expectedLunchEndStr: '--:--',
    workedMinutes: 0,
    workedText: workedWaitText,
    remainingWorkMinutes: expected,
    remainingWorkText: 'Aguardando 1ª marcação',
    predictedExitStr: '--:--',
    workloadPercent: 0,
    workloadReached: false,
    workloadTargetEpoch: null,
    shiftActiveNow: false,
    nextPunchLabel: 'Entrada',
    todayPunchesSummary: 'Sem batidas hoje',
    lastPunchType: '',
    lastPunchShortTime: '',
    anchorEpoch: null,
    anchorWorkedMinutes: 0,
    anchorTodayDeltaMinutes: 0,
    autoSyncStatus: 'standby',
    lastAutoSyncEpoch: null,
    eventSeq: state.eventSeq + 1,
    updatedAtEpoch: nowMs,
  };
}

/**
 * Advances live workday counters every 1 minute while the shift is active
 * (after 1st punch and before final clock-out `saida`), even when the Web App is closed.
 * Returns `null` when in standby, stopped after exit, or before 60s have elapsed.
 */
export function advanceCompanionStateOneMinute(
  state: CompanionStatePayload,
  nowMs: number = Date.now()
): CompanionStatePayload | null {
  const status = computeCompanionAutoSyncStatus(state);
  if (status !== 'active_1m') {
    return null;
  }

  const lastTickEpoch = state.lastAutoSyncEpoch ?? state.updatedAtEpoch ?? 0;
  if (nowMs - lastTickEpoch < COMPANION_AUTO_SYNC_INTERVAL_MS) {
    return null;
  }

  const anchorMs = state.anchorEpoch ?? state.updatedAtEpoch ?? nowMs;
  const baseWorked = Math.max(0, state.anchorWorkedMinutes ?? state.workedMinutes ?? 0);
  const activelyClocking = Boolean(state.shiftActiveNow && !state.lunchActive);

  const elapsedSinceAnchorMins =
    activelyClocking && nowMs > anchorMs
      ? Math.min(MAX_PASSIVE_WORK_PROJECTION_MINUTES, Math.floor((nowMs - anchorMs) / 60_000))
      : 0;

  const nextWorked = activelyClocking
    ? Math.max(state.workedMinutes, baseWorked + elapsedSinceAnchorMins)
    : state.workedMinutes;
  const expected = Math.max(0, state.expectedMinutes || 0);
  const nextRemaining = Math.max(0, expected - nextWorked);
  const nextPercent =
    expected > 0
      ? Math.min(100, Math.round((nextWorked / expected) * 100))
      : nextWorked > 0
        ? 100
        : 0;
  const nextReached = expected > 0 ? nextWorked >= expected : nextWorked > 0;

  const isPrivacyMasked =
    state.bankText.includes('••') || state.predictedExitStr.includes('••');

  let nextRemainingText = state.remainingWorkText;
  let nextWorkedText = state.workedText;
  let nextBankText = state.bankText;

  if (!isPrivacyMasked) {
    if (expected === 0) {
      nextRemainingText = nextWorked > 0 ? 'Dia extra' : 'Dia de folga';
      nextWorkedText =
        nextWorked > 0
          ? `Folga · ${formatMinutesToHours(nextWorked, false)} extras`
          : 'Dia de folga / Sem carga';
    } else if (nextReached) {
      nextRemainingText = '✓ Meta concluída';
      const extraMins = nextWorked - expected;
      nextWorkedText =
        extraMins > 0
          ? `✓ Carga atingida (+${formatMinutesToHours(extraMins, false)})`
          : '✓ Carga de hoje 100% atingida';
    } else {
      nextRemainingText = state.lunchActive
        ? `Falta ${formatMinutesToHours(nextRemaining, false)} (após retorno)`
        : `Falta ${formatMinutesToHours(nextRemaining, false)}`;
      if (state.predictedExitStr && state.predictedExitStr !== '--:--') {
        nextWorkedText = `${formatMinutesToHours(nextWorked, false)} / ${formatMinutesToHours(
          expected,
          false
        )} (${nextPercent}% · ${nextRemainingText} · Saída ${state.predictedExitStr})`;
      } else {
        nextWorkedText = `${formatMinutesToHours(nextWorked, false)} / ${formatMinutesToHours(
          expected,
          false
        )} (${nextPercent}% · ${nextRemainingText})`;
      }
    }

    if (
      typeof state.anchorLiveBankMinutes === 'number' &&
      Number.isFinite(state.anchorLiveBankMinutes) &&
      typeof state.anchorTodayDeltaMinutes === 'number' &&
      Number.isFinite(state.anchorTodayDeltaMinutes)
    ) {
      const gainedMinutes = nextWorked - baseWorked;
      const nextBank = state.anchorLiveBankMinutes + gainedMinutes;
      const nextTodayDelta = state.anchorTodayDeltaMinutes + gainedMinutes;
      nextBankText = `${formatMinutesToHours(nextBank, true)} (${formatMinutesToHours(
        nextTodayDelta,
        true
      )})`;
    }
  }

  return {
    ...state,
    workedMinutes: nextWorked,
    remainingWorkMinutes: nextRemaining,
    workloadPercent: nextPercent,
    workloadReached: nextReached,
    workedText: nextWorkedText,
    remainingWorkText: nextRemainingText,
    bankText: nextBankText,
    autoSyncStatus: 'active_1m',
    lastAutoSyncEpoch: nowMs,
    updatedAtEpoch: nowMs,
    eventSeq: state.eventSeq + 1,
  };
}

/**
 * Updates Companion state immediately when the 24h cloud auto-punch backend
 * executes a punch while the Web App is closed.
 */
export function applyCloudPunchToCompanionState(
  state: CompanionStatePayload,
  params: {
    punchTimes?: string[];
    localShortTime: string;
    localRawDate: string;
    kind: 'scheduled' | 'lunch_return';
    nowMs?: number;
  }
): CompanionStatePayload {
  const nowMs = params.nowMs ?? Date.now();
  const rolled =
    state.dateRaw && params.localRawDate && state.dateRaw !== params.localRawDate
      ? rolloverCompanionStateForNewDay(state, params.localRawDate, nowMs)
      : state;

  const cleanTimes = Array.isArray(params.punchTimes)
    ? params.punchTimes.map((t) => String(t).slice(0, 5)).filter((t) => /^\d{2}:\d{2}$/.test(t))
    : [];

  const prevCount =
    !rolled.hasFirstPunchToday || rolled.todayPunchesSummary === 'Sem batidas hoje'
      ? 0
      : rolled.todayPunchesSummary
          .split('·')
          .map((s) => s.trim())
          .filter(Boolean).length;

  const mergedTimes =
    cleanTimes.length > 0
      ? cleanTimes
      : prevCount === 0
        ? [params.localShortTime]
        : rolled.todayPunchesSummary.includes(params.localShortTime)
          ? rolled.todayPunchesSummary.split('·').map((s) => s.trim()).filter(Boolean)
          : [
              ...rolled.todayPunchesSummary.split('·').map((s) => s.trim()).filter(Boolean),
              params.localShortTime,
            ];

  const punchCount = mergedTimes.length;
  let lastPunchType = 'entrada';
  let nextPunchLabel = 'Saída Almoço';
  let shiftActiveNow = true;
  let shiftEndedToday = false;
  let lunchActive = rolled.lunchActive;
  let lunchStartEpoch = rolled.lunchStartEpoch;
  let lunchTargetEpoch = rolled.lunchTargetEpoch;
  let expectedLunchEndStr = rolled.expectedLunchEndStr;

  if (params.kind === 'lunch_return' || punchCount === 3) {
    lastPunchType = 'almoco_volta';
    nextPunchLabel = 'Saída Final';
    lunchActive = false;
    lunchStartEpoch = null;
    lunchTargetEpoch = null;
    expectedLunchEndStr = '--:--';
    shiftActiveNow = true;
    shiftEndedToday = false;
  } else if (punchCount === 2) {
    lastPunchType = 'almoco_ida';
    nextPunchLabel = 'Volta Almoço';
    shiftActiveNow = false;
    shiftEndedToday = false;
  } else if (punchCount >= 4 && punchCount % 2 === 0) {
    lastPunchType = 'saida';
    nextPunchLabel = 'Hora Extra (Entrada)';
    lunchActive = false;
    lunchStartEpoch = null;
    lunchTargetEpoch = null;
    expectedLunchEndStr = '--:--';
    shiftActiveNow = false;
    shiftEndedToday = true;
  } else if (punchCount > 4) {
    lastPunchType = 'entrada';
    nextPunchLabel = 'Hora Extra (Saída)';
    lunchActive = false;
    shiftActiveNow = true;
    shiftEndedToday = false;
  }

  const autoSyncStatus: CompanionAutoSyncStatus = shiftEndedToday
    ? 'stopped_after_exit'
    : 'active_1m';

  return {
    ...rolled,
    dateRaw: params.localRawDate,
    hasFirstPunchToday: true,
    lunchActive,
    lunchStartEpoch,
    lunchTargetEpoch,
    expectedLunchEndStr,
    shiftActiveNow,
    shiftEndedToday,
    lastPunchType,
    lastPunchShortTime: mergedTimes[mergedTimes.length - 1] || params.localShortTime,
    nextPunchLabel,
    todayPunchesSummary: mergedTimes.join(' · '),
    anchorEpoch: nowMs,
    anchorWorkedMinutes: rolled.workedMinutes,
    autoSyncStatus,
    lastAutoSyncEpoch: shiftEndedToday ? rolled.lastAutoSyncEpoch ?? nowMs : nowMs,
    updatedAtEpoch: nowMs,
    eventSeq: rolled.eventSeq + 1,
  };
}

export function shouldTriggerLunchOverlay(state: CompanionStatePayload): boolean {
  return (
    state.hasFirstPunchToday &&
    state.lunchActive &&
    typeof state.lunchTargetEpoch === 'number' &&
    Number.isFinite(state.lunchTargetEpoch) &&
    state.lunchTargetEpoch > 0
  );
}

export function shouldStayInCompanionStandby(state: CompanionStatePayload): boolean {
  return !state.hasFirstPunchToday;
}

export function isCompanionHandlingNotifications(params: {
  lastAckEpoch?: number | null;
  sseConnected?: boolean;
  suppressWebWhenCompanionActive?: boolean;
  nowMs?: number;
  ttlMs?: number;
}): boolean {
  const {
    lastAckEpoch = null,
    sseConnected = false,
    suppressWebWhenCompanionActive = true,
    nowMs = Date.now(),
    ttlMs = COMPANION_ACTIVE_TTL_MS,
  } = params;

  if (!suppressWebWhenCompanionActive) return false;
  if (sseConnected) return true;
  if (typeof lastAckEpoch !== 'number' || !Number.isFinite(lastAckEpoch) || lastAckEpoch <= 0) {
    return false;
  }
  return nowMs - lastAckEpoch <= ttlMs;
}

export function parseStoredCredentialsJson(
  rawJson: string | null | undefined
): { usuario: string; senha: string } | null {
  if (!rawJson || typeof rawJson !== 'string') return null;
  try {
    const parsed = JSON.parse(rawJson) as { usuario?: unknown; senha?: unknown };
    const usuario = typeof parsed?.usuario === 'string' ? parsed.usuario.trim() : '';
    const senha = typeof parsed?.senha === 'string' ? parsed.senha : '';
    if (usuario && senha.trim()) {
      return { usuario, senha };
    }
    return null;
  } catch {
    return null;
  }
}

