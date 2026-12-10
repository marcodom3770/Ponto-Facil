import {
  BancoDeHorasBaselineConfig,
  DEFAULT_BANCO_BASELINE,
  PunchRecord,
  WorkScheduleConfig,
  calculateCombinedBankOfHours,
  calculateDailyBalance,
  calculateJourneyPrediction,
  calculateRemainingSeconds,
  formatCountdown,
  formatLocalRawDate,
  formatMinutesToHours,
  formatShortTime,
  resolvePunchRawDate,
  timeStringToMinutes,
} from './punch-rules';

export const HOURLY_BANK_REMINDER_MS = 60 * 60 * 1000;

export type OverlayDisplayMode = 'detailed' | 'simplified';

export interface OverlayReminderConfig {
  autoOpenOverlay: boolean;
  workloadAlertEnabled: boolean;
  hourlyBankReminderEnabled: boolean;
  lastWorkloadAlertDateRaw: string;
  lastHourlyBankReminderEpoch: number;
  overlayMode: OverlayDisplayMode;
  suppressWebWhenCompanionActive: boolean;
}

export const DEFAULT_OVERLAY_REMINDER_CONFIG: OverlayReminderConfig = {
  autoOpenOverlay: true,
  workloadAlertEnabled: true,
  hourlyBankReminderEnabled: true,
  lastWorkloadAlertDateRaw: '',
  lastHourlyBankReminderEpoch: 0,
  overlayMode: 'detailed',
  suppressWebWhenCompanionActive: true,
};

export interface LiveOverlaySnapshot {
  hasFirstPunchToday: boolean;
  lunchStatus: 'active' | 'due' | 'idle';
  lunchRemainingSeconds: number;
  lunchTargetTimeShort: string;
  lunchStatusText: string;
  workedMinutes: number;
  expectedMinutes: number;
  remainingWorkMinutes: number;
  remainingWorkFormatted: string;
  predictedExitTimeShort: string;
  workloadPercent: number;
  isWorkloadReached: boolean;
  workloadTargetEpoch: number | null;
  workloadTargetTimeShort: string;
  workloadStatusText: string;
  liveBankTotalMinutes: number;
  liveBankFormatted: string;
  todayDeltaMinutes: number;
  todayDeltaFormatted: string;
  shiftActiveNow: boolean;
  summaryNotificationTitle: string;
  summaryNotificationBody: string;
}

/**
 * Computes the complete live Banco de Horas balance (including the saved baseline
 * and today's ongoing clocked-in minutes up to `nowDate`).
 */
export function calculateLiveBankOfHoursMinutes(
  allPunches: PunchRecord[],
  schedule: WorkScheduleConfig,
  baseline: BancoDeHorasBaselineConfig = DEFAULT_BANCO_BASELINE,
  nowDate: Date = new Date()
): number {
  const todayRaw = formatLocalRawDate(nowDate);
  const grouped = new Map<string, { rawDate: string | null; items: PunchRecord[] }>();

  for (const punch of allPunches) {
    const raw = resolvePunchRawDate([punch], punch.dateStr || '');
    const key = raw || punch.dateStr || todayRaw;
    if (!grouped.has(key)) {
      grouped.set(key, { rawDate: raw, items: [] });
    }
    grouped.get(key)!.items.push(punch);
  }

  const dailyEntries: Array<{ rawDate: string | null; balanceMinutes: number }> = [];
  for (const group of grouped.values()) {
    let refDate = nowDate;
    if (group.rawDate && /^\d{4}-\d{2}-\d{2}$/.test(group.rawDate)) {
      const [y, m, d] = group.rawDate.split('-').map(Number);
      refDate = new Date(y, m - 1, d, 12, 0, 0);
    }
    const isToday = group.rawDate === todayRaw;
    const balance = calculateDailyBalance(
      group.items,
      schedule,
      refDate,
      isToday ? nowDate : undefined
    );
    dailyEntries.push({
      rawDate: group.rawDate,
      balanceMinutes: balance.balanceMinutes,
    });
  }

  const combined = calculateCombinedBankOfHours(dailyEntries, baseline);
  return combined.totalCombinedMinutes;
}

export function calculateLiveOverlaySnapshot(params: {
  punches: PunchRecord[];
  todayPunches: PunchRecord[];
  schedule: WorkScheduleConfig;
  baseline?: BancoDeHorasBaselineConfig;
  nowDate?: Date;
  lunchActive?: boolean;
  lunchStartEpoch?: number | null;
  lunchTargetEpoch?: number | null;
  lunchDurationMinutes?: number;
  expectedLunchEndStr?: string;
  privacyMode?: boolean;
}): LiveOverlaySnapshot {
  const {
    punches,
    todayPunches,
    schedule,
    baseline = DEFAULT_BANCO_BASELINE,
    nowDate = new Date(),
    lunchActive = false,
    lunchStartEpoch = null,
    lunchTargetEpoch = null,
    lunchDurationMinutes = 60,
    expectedLunchEndStr = '',
    privacyMode = false,
  } = params;

  const nowMs = nowDate.getTime();
  const sortedToday = [...(todayPunches || [])].sort(
    (a, b) => timeStringToMinutes(a.shortTime || a.time) - timeStringToMinutes(b.shortTime || b.time)
  );

  // 1. Lunch status
  let lunchStatus: 'active' | 'due' | 'idle' = 'idle';
  let lunchRemainingSeconds = 0;
  let lunchTargetTimeShort = '--:--';
  let lunchStatusText = 'Aguardando almoço';

  if (lunchActive && lunchTargetEpoch) {
    lunchRemainingSeconds = calculateRemainingSeconds(
      lunchStartEpoch ?? lunchTargetEpoch - lunchDurationMinutes * 60_000,
      lunchDurationMinutes,
      nowMs,
      lunchTargetEpoch
    );
    lunchTargetTimeShort = privacyMode
      ? '••:••'
      : (expectedLunchEndStr || formatShortTime(new Date(lunchTargetEpoch))).slice(0, 5);
    if (lunchRemainingSeconds > 0) {
      lunchStatus = 'active';
      lunchStatusText = `Volta ${lunchTargetTimeShort} (${formatCountdown(lunchRemainingSeconds)})`;
    } else {
      lunchStatus = 'due';
      lunchStatusText = `Volta às ${lunchTargetTimeShort} AGORA!`;
    }
  } else if (sortedToday.length >= 3) {
    const returnTime = privacyMode
      ? '••:••'
      : sortedToday[2].shortTime || sortedToday[2].time.slice(0, 5);
    lunchStatus = 'idle';
    lunchStatusText = `Retornou às ${returnTime}`;
  } else if (sortedToday.length === 2) {
    lunchStatus = 'idle';
    lunchStatusText = 'Em intervalo de almoço';
  }

  // 2. Daily workload status
  const hasFirstPunchToday = sortedToday.length > 0;
  const todayBalance = calculateDailyBalance(sortedToday, schedule, nowDate, nowDate);
  const prediction = calculateJourneyPrediction(sortedToday, schedule, nowDate, nowDate);
  const workedMinutes = todayBalance.workedMinutes;
  const expectedMinutes = todayBalance.expectedMinutes;
  const remainingWorkMinutes = Math.max(0, expectedMinutes - workedMinutes);
  const isWorkloadReached =
    expectedMinutes > 0 ? workedMinutes >= expectedMinutes : workedMinutes > 0;
  const workloadPercent =
    expectedMinutes > 0
      ? Math.min(100, Math.round((workedMinutes / expectedMinutes) * 100))
      : workedMinutes > 0
        ? 100
        : 0;
  const shiftActiveNow = todayBalance.inProgress && !lunchActive;

  let workloadTargetEpoch: number | null = null;
  let workloadTargetTimeShort = '--:--';
  if (shiftActiveNow && expectedMinutes > 0 && remainingWorkMinutes > 0) {
    const minuteAnchor = new Date(nowMs);
    minuteAnchor.setSeconds(0, 0);
    workloadTargetEpoch = minuteAnchor.getTime() + remainingWorkMinutes * 60_000;
    workloadTargetTimeShort = privacyMode
      ? '••:••'
      : formatShortTime(new Date(workloadTargetEpoch));
  }

  const predictedExitTimeShort = privacyMode
    ? '••:••'
    : prediction.predictedExitTimeStr || workloadTargetTimeShort;

  let remainingWorkFormatted: string;
  if (!hasFirstPunchToday) {
    remainingWorkFormatted = 'Aguardando 1ª marcação';
  } else if (expectedMinutes === 0) {
    remainingWorkFormatted = workedMinutes > 0 ? 'Dia extra' : 'Dia de folga';
  } else if (isWorkloadReached) {
    remainingWorkFormatted = '✓ Meta concluída';
  } else if (lunchActive || sortedToday.length === 2) {
    remainingWorkFormatted = `Falta ${formatMinutesToHours(remainingWorkMinutes, false)} (após retorno)`;
  } else {
    remainingWorkFormatted = `Falta ${formatMinutesToHours(remainingWorkMinutes, false)}`;
  }

  let workloadStatusText: string;
  if (!hasFirstPunchToday) {
    workloadStatusText =
      expectedMinutes > 0
        ? `Aguardando 1ª marcação (Meta ${formatMinutesToHours(expectedMinutes, false)})`
        : 'Aguardando marcação';
  } else if (expectedMinutes === 0) {
    workloadStatusText =
      workedMinutes > 0
        ? `Folga · ${formatMinutesToHours(workedMinutes, false)} extras`
        : 'Dia de folga / Sem carga';
  } else if (isWorkloadReached) {
    const extraMins = workedMinutes - expectedMinutes;
    workloadStatusText =
      extraMins > 0
        ? `✓ Carga atingida (+${formatMinutesToHours(extraMins, false)})`
        : '✓ Carga de hoje 100% atingida';
  } else if (predictedExitTimeShort !== '--:--') {
    workloadStatusText = `${formatMinutesToHours(workedMinutes, false)} / ${formatMinutesToHours(
      expectedMinutes,
      false
    )} (${workloadPercent}% · ${remainingWorkFormatted} · Saída ${predictedExitTimeShort})`;
  } else {
    workloadStatusText = `${formatMinutesToHours(workedMinutes, false)} / ${formatMinutesToHours(
      expectedMinutes,
      false
    )} (${workloadPercent}% · ${remainingWorkFormatted})`;
  }

  // 3. Live Banco de Horas total
  const liveBankTotalMinutes = calculateLiveBankOfHoursMinutes(
    punches,
    schedule,
    baseline,
    nowDate
  );
  const liveBankFormatted = privacyMode
    ? '••h ••m'
    : formatMinutesToHours(liveBankTotalMinutes, true);
  const todayDeltaMinutes = todayBalance.balanceMinutes;
  const todayDeltaFormatted = privacyMode
    ? '••h ••m'
    : formatMinutesToHours(todayDeltaMinutes, true);

  const summaryNotificationTitle = !hasFirstPunchToday
    ? `⏳ Aguardando 1ª marcação · Banco ${liveBankFormatted}`
    : isWorkloadReached
      ? `✓ Carga OK (${workloadPercent}%) · Banco ${liveBankFormatted}`
      : `⏱️ ${remainingWorkFormatted}${predictedExitTimeShort !== '--:--' ? ` · Saída ${predictedExitTimeShort}` : ''}`;

  const summaryNotificationBody = [
    `Carga: ${workloadStatusText}`,
    `Almoço: ${lunchStatusText}`,
    `Banco: ${liveBankFormatted} (${todayDeltaFormatted})`,
  ].join(' • ');

  return {
    hasFirstPunchToday,
    lunchStatus,
    lunchRemainingSeconds,
    lunchTargetTimeShort,
    lunchStatusText,
    workedMinutes,
    expectedMinutes,
    remainingWorkMinutes,
    remainingWorkFormatted,
    predictedExitTimeShort,
    workloadPercent,
    isWorkloadReached,
    workloadTargetEpoch,
    workloadTargetTimeShort,
    workloadStatusText,
    liveBankTotalMinutes,
    liveBankFormatted,
    todayDeltaMinutes,
    todayDeltaFormatted,
    shiftActiveNow,
    summaryNotificationTitle,
    summaryNotificationBody,
  };
}

export interface OverlayReminderEvaluation {
  shouldFireWorkloadAlert: boolean;
  shouldFireHourlyBankAlert: boolean;
  shouldInitializeHourlyAnchor: boolean;
  nextHourlyReminderEpoch: number | null;
  hourlyRemainingSeconds: number;
}

export function evaluateOverlayReminderTriggers(params: {
  snapshot: LiveOverlaySnapshot;
  config: OverlayReminderConfig;
  nowMs: number;
  todayRaw: string;
}): OverlayReminderEvaluation {
  const { snapshot, config, nowMs, todayRaw } = params;

  // Stay silently on standby until the first punch of the day is recorded
  if (!snapshot.hasFirstPunchToday) {
    return {
      shouldFireWorkloadAlert: false,
      shouldFireHourlyBankAlert: false,
      shouldInitializeHourlyAnchor: false,
      nextHourlyReminderEpoch: null,
      hourlyRemainingSeconds: 0,
    };
  }

  const shouldFireWorkloadAlert = Boolean(
    config.workloadAlertEnabled &&
      snapshot.expectedMinutes > 0 &&
      snapshot.isWorkloadReached &&
      config.lastWorkloadAlertDateRaw !== todayRaw
  );

  if (!config.hourlyBankReminderEnabled) {
    return {
      shouldFireWorkloadAlert,
      shouldFireHourlyBankAlert: false,
      shouldInitializeHourlyAnchor: false,
      nextHourlyReminderEpoch: null,
      hourlyRemainingSeconds: 0,
    };
  }

  if (!config.lastHourlyBankReminderEpoch || config.lastHourlyBankReminderEpoch <= 0) {
    return {
      shouldFireWorkloadAlert,
      shouldFireHourlyBankAlert: false,
      shouldInitializeHourlyAnchor: true,
      nextHourlyReminderEpoch: nowMs + HOURLY_BANK_REMINDER_MS,
      hourlyRemainingSeconds: Math.round(HOURLY_BANK_REMINDER_MS / 1000),
    };
  }

  const nextDue = config.lastHourlyBankReminderEpoch + HOURLY_BANK_REMINDER_MS;
  const remainingMs = Math.max(0, nextDue - nowMs);
  const shouldFireHourlyBankAlert = nowMs >= nextDue;

  return {
    shouldFireWorkloadAlert,
    shouldFireHourlyBankAlert,
    shouldInitializeHourlyAnchor: false,
    nextHourlyReminderEpoch: shouldFireHourlyBankAlert ? nowMs + HOURLY_BANK_REMINDER_MS : nextDue,
    hourlyRemainingSeconds: Math.ceil(remainingMs / 1000),
  };
}

/**
 * Projects live Banco de Horas minutes on the server while the PWA is closed,
 * capping passive elapsed shift accrual to avoid runaway projections on abandoned punches.
 */
export function projectClosedAppBankMinutes(params: {
  liveBankAtSyncMinutes: number;
  syncedAtEpoch: number;
  shiftActiveNow: boolean;
  nowMs: number;
  maxShiftProjectionMinutes?: number;
}): number {
  const {
    liveBankAtSyncMinutes,
    syncedAtEpoch,
    shiftActiveNow,
    nowMs,
    maxShiftProjectionMinutes = 12 * 60,
  } = params;

  if (!shiftActiveNow || !Number.isFinite(syncedAtEpoch) || nowMs <= syncedAtEpoch) {
    return liveBankAtSyncMinutes;
  }

  const elapsedMinutes = Math.min(
    maxShiftProjectionMinutes,
    Math.max(0, Math.floor((nowMs - syncedAtEpoch) / 60_000))
  );
  return liveBankAtSyncMinutes + elapsedMinutes;
}

export function formatBankHourPushBody(params: {
  projectedBankMinutes: number;
  shiftActiveNow: boolean;
  expectedMinutesToday: number;
  workedMinutesAtSync: number;
  syncedAtEpoch: number;
  nowMs: number;
}): { title: string; body: string } {
  const {
    projectedBankMinutes,
    shiftActiveNow,
    expectedMinutesToday,
    workedMinutesAtSync,
    syncedAtEpoch,
    nowMs,
  } = params;

  const formattedBank = formatMinutesToHours(projectedBankMinutes, true);
  const elapsed =
    shiftActiveNow && nowMs > syncedAtEpoch
      ? Math.min(12 * 60, Math.floor((nowMs - syncedAtEpoch) / 60_000))
      : 0;
  const projectedWorked = workedMinutesAtSync + elapsed;

  const progressPart =
    expectedMinutesToday > 0
      ? `Carga hoje: ${formatMinutesToHours(projectedWorked, false)} / ${formatMinutesToHours(
          expectedMinutesToday,
          false
        )} (${Math.min(100, Math.round((projectedWorked / expectedMinutesToday) * 100))}%)`
      : `Trabalhado hoje: ${formatMinutesToHours(projectedWorked, false)}`;

  return {
    title: `⏱️ Banco de Horas Agora: ${formattedBank}`,
    body: `${progressPart} • ${
      shiftActiveNow ? 'Turno ativo (contando em tempo real)' : 'Saldo atualizado a cada 1h'
    }`,
  };
}
