export interface CompanionStatePayload {
  code: string;
  webAppUrl: string;
  lunchActive: boolean;
  lunchStartEpoch: number | null;
  lunchTargetEpoch: number | null;
  expectedLunchEndStr: string;
  workedText: string;
  workloadReached: boolean;
  bankText: string;
  nextPunchLabel: string;
  todayPunchesSummary: string;
  lastPunchType: string;
  lastPunchShortTime: string;
  autoOpenWebOnLunchEnd: boolean;
  eventSeq: number;
  updatedAtEpoch: number;
  lastCompanionAckEpoch: number | null;
  lastCompanionDeviceLabel: string | null;
}

function clampText(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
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

export function mergeCompanionState(
  existing: CompanionStatePayload | undefined,
  patch: Partial<CompanionStatePayload> & { code: string }
): CompanionStatePayload {
  const safeCode = normalizeCompanionCode(patch.code) || existing?.code || generateCompanionCode();
  const nextSeq = (existing?.eventSeq ?? 0) + 1;

  return {
    code: safeCode,
    webAppUrl: sanitizeWebAppUrl(patch.webAppUrl ?? existing?.webAppUrl),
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
    workedText: clampText(patch.workedText ?? existing?.workedText, 64, '00h 00m'),
    workloadReached:
      typeof patch.workloadReached === 'boolean'
        ? patch.workloadReached
        : Boolean(existing?.workloadReached),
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
    state.lunchActive &&
    typeof state.lunchTargetEpoch === 'number' &&
    Number.isFinite(state.lunchTargetEpoch) &&
    state.lunchTargetEpoch > 0
  );
}
