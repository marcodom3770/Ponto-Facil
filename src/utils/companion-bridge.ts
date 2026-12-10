export type CompanionOverlayMode = 'detailed' | 'simplified';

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

export function mergeCompanionState(
  existing: CompanionStatePayload | undefined,
  patch: Partial<CompanionStatePayload> & { code: string }
): CompanionStatePayload {
  const safeCode = normalizeCompanionCode(patch.code) || existing?.code || generateCompanionCode();
  const nextSeq = (existing?.eventSeq ?? 0) + 1;

  return {
    code: safeCode,
    webAppUrl: sanitizeWebAppUrl(patch.webAppUrl ?? existing?.webAppUrl),
    hasFirstPunchToday:
      typeof patch.hasFirstPunchToday === 'boolean'
        ? patch.hasFirstPunchToday
        : Boolean(existing?.hasFirstPunchToday),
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
    workedMinutes:
      typeof patch.workedMinutes === 'number' && Number.isFinite(patch.workedMinutes)
        ? Math.max(0, Math.round(patch.workedMinutes))
        : existing?.workedMinutes ?? 0,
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
    shiftActiveNow:
      typeof patch.shiftActiveNow === 'boolean'
        ? patch.shiftActiveNow
        : Boolean(existing?.shiftActiveNow),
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
    lastPunchType: clampText(patch.lastPunchType ?? existing?.lastPunchType, 24, ''),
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
    updatedAtEpoch: Date.now(),
    lastCompanionAckEpoch:
      typeof patch.lastCompanionAckEpoch === 'number'
        ? patch.lastCompanionAckEpoch
        : existing?.lastCompanionAckEpoch ?? null,
    lastCompanionDeviceLabel:
      patch.lastCompanionDeviceLabel !== undefined
        ? clampText(patch.lastCompanionDeviceLabel, 64) || null
        : existing?.lastCompanionDeviceLabel ?? null,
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
