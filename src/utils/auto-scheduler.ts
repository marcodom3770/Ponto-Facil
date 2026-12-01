import {
  formatLocalRawDate,
  formatShortTime,
  normalizePortalMarcacoes,
  PunchRecord,
} from './punch-rules';

export type ScheduledPunchRecurrence = 'once' | 'daily';
export type ScheduledPunchMode = 'real' | 'simulado';
export type ScheduledPunchStatus = 'pending' | 'running' | 'completed' | 'failed';

export interface ScheduledPunchJob {
  id: string;
  enabled: boolean;
  targetTime: string; // HH:MM
  targetEpoch: number; // UTC ms computed in user's local timezone
  recurrence: ScheduledPunchRecurrence;
  punchMode: ScheduledPunchMode;
  label?: string;
  lastRunDateRaw?: string; // YYYY-MM-DD
  status: ScheduledPunchStatus;
  lastError?: string;
  executedAt?: string;
}

export interface AutoPunchConfig {
  autoLunchReturnEnabled: boolean;
  autoLunchReturnMode: ScheduledPunchMode;
  serverCloudBackupEnabled: boolean;
  cloudServerUrl?: string;
  scheduledJobs: ScheduledPunchJob[];
}

export interface ServerAutoPunchExecution {
  executionId: string;
  jobId: string;
  userKey?: string;
  kind: 'scheduled' | 'lunch_return';
  executedAtIso: string;
  localTimeStr: string;
  localShortTime: string;
  localDateStr: string;
  localRawDate: string;
  mode: ScheduledPunchMode;
  success: boolean;
  error?: string;
  portalPunches?: string[];
}

export const MISSED_JOB_GRACE_MS = 5 * 60 * 1000;

export const DEFAULT_AUTO_PUNCH_CONFIG: AutoPunchConfig = {
  autoLunchReturnEnabled: false,
  autoLunchReturnMode: 'real',
  serverCloudBackupEnabled: true,
  cloudServerUrl: '',
  scheduledJobs: [],
};

export function isValidCloudServerUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return Boolean(parsed.hostname);
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function buildCloudApiUrl(apiPath: string, cloudServerUrl?: string): string {
  const cleanPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  const trimmed = (cloudServerUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed || !isValidCloudServerUrl(trimmed)) {
    return cleanPath;
  }
  return `${trimmed}${cleanPath}`;
}

export function isValidHHMM(timeStr: string): boolean {
  return /^([01]\d|2[0-3]):([0-5]\d)$/.test(timeStr.trim());
}

/**
 * Computes the next trigger timestamp (UTC ms) for a local HH:MM schedule.
 * If the minute today has already passed (or already executed today), rolls forward to tomorrow.
 */
export function computeNextScheduledEpoch(
  targetTimeHHMM: string,
  nowDate: Date = new Date(),
  lastRunDateRaw?: string
): { targetEpoch: number; isTomorrow: boolean } {
  const trimmed = targetTimeHHMM.trim();
  const match = trimmed.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!match) {
    throw new Error(`Horário programado inválido: "${targetTimeHHMM}"`);
  }

  const hours = Number(match[1]);
  const minutes = Number(match[2]);

  const candidate = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate(),
    hours,
    minutes,
    0,
    0
  );

  const todayRaw = formatLocalRawDate(nowDate);
  const alreadyRanToday = lastRunDateRaw === todayRaw;

  if (alreadyRanToday || candidate.getTime() <= nowDate.getTime()) {
    candidate.setDate(candidate.getDate() + 1);
    return { targetEpoch: candidate.getTime(), isTomorrow: true };
  }

  return { targetEpoch: candidate.getTime(), isTomorrow: false };
}

export function shouldTriggerScheduledJob(
  job: ScheduledPunchJob,
  nowEpoch: number,
  graceWindowMs: number = MISSED_JOB_GRACE_MS
): boolean {
  if (!job.enabled || job.status !== 'pending') return false;
  if (!Number.isFinite(job.targetEpoch)) return false;
  const elapsed = nowEpoch - job.targetEpoch;
  return elapsed >= 0 && elapsed <= graceWindowMs;
}

export function isScheduledJobExpired(
  job: ScheduledPunchJob,
  nowEpoch: number,
  graceWindowMs: number = MISSED_JOB_GRACE_MS
): boolean {
  if (!job.enabled || job.status !== 'pending') return false;
  return nowEpoch - job.targetEpoch > graceWindowMs;
}

export function advanceJobAfterExecution(
  job: ScheduledPunchJob,
  executedDate: Date,
  success: boolean,
  errorMessage?: string
): ScheduledPunchJob {
  const todayRaw = formatLocalRawDate(executedDate);
  const executedAt = executedDate.toISOString();

  if (job.recurrence === 'daily') {
    const { targetEpoch } = computeNextScheduledEpoch(job.targetTime, executedDate, todayRaw);
    return {
      ...job,
      enabled: true,
      status: 'pending',
      targetEpoch,
      lastRunDateRaw: todayRaw,
      executedAt,
      lastError: success ? undefined : errorMessage || 'Falha na última execução.',
    };
  }

  return {
    ...job,
    enabled: false,
    status: success ? 'completed' : 'failed',
    lastRunDateRaw: todayRaw,
    executedAt,
    lastError: success ? undefined : errorMessage || 'Não foi possível bater o ponto.',
  };
}

export function shouldTriggerAutoLunchReturn(
  lunchActive: boolean,
  remainingSeconds: number,
  config: Pick<AutoPunchConfig, 'autoLunchReturnEnabled'>
): boolean {
  return Boolean(lunchActive && remainingSeconds <= 0 && config.autoLunchReturnEnabled);
}

export function formatScheduleCountdown(targetEpoch: number, nowEpoch: number = Date.now()): string {
  const diffSec = Math.max(0, Math.ceil((targetEpoch - nowEpoch) / 1000));
  if (diffSec <= 0) return 'agora';
  if (diffSec < 60) return `em ${diffSec}s`;

  const totalMins = Math.ceil(diffSec / 60);
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;

  if (hrs > 0) {
    return mins > 0 ? `em ${hrs}h ${String(mins).padStart(2, '0')}m` : `em ${hrs}h`;
  }
  return `em ${mins} min`;
}

function inferPunchTypeForCount(
  countBefore: number
): 'entrada' | 'almoco_ida' | 'almoco_volta' | 'saida' {
  if (countBefore === 0) return 'entrada';
  if (countBefore === 1) return 'almoco_ida';
  if (countBefore === 2) return 'almoco_volta';
  return 'saida';
}

/**
 * Merges successful cloud-executed punches into local history without creating duplicates
 * when the browser reconnects after being offline or closed.
 */
export function reconcileServerExecutions(
  localPunches: PunchRecord[],
  executions: ServerAutoPunchExecution[],
  alreadyProcessedIds: string[] = []
): {
  punches: PunchRecord[];
  newlyAdded: PunchRecord[];
  processedIds: string[];
} {
  const processedSet = new Set(alreadyProcessedIds);
  let nextPunches = [...localPunches];
  const newlyAdded: PunchRecord[] = [];

  const sortedExecs = [...executions].sort((a, b) =>
    a.executedAtIso.localeCompare(b.executedAtIso)
  );

  for (const exec of sortedExecs) {
    if (processedSet.has(exec.executionId)) continue;
    processedSet.add(exec.executionId);
    if (!exec.success) continue;

    const existingToday = nextPunches.filter((p) => {
      if (p.id === 'mock-1' || p.id === 'mock-2') return false;
      if (p.rawDate) return p.rawDate === exec.localRawDate;
      return (p.dateStr || '').trim().toLowerCase() === exec.localDateStr.trim().toLowerCase();
    });
    const existingTimes = new Set(
      existingToday.map((p) => p.shortTime || p.time.slice(0, 5))
    );

    const shortT = exec.localShortTime || exec.localTimeStr.slice(0, 5);
    if (!existingTimes.has(shortT)) {
      const punchType =
        exec.kind === 'lunch_return' && existingToday.length <= 2
          ? 'almoco_volta'
          : inferPunchTypeForCount(existingToday.length);

      const rec: PunchRecord = {
        id: `punch-cloud-${exec.executionId}`,
        time: exec.localTimeStr,
        shortTime: shortT,
        dateStr: exec.localDateStr,
        rawDate: exec.localRawDate,
        isLunch: punchType === 'almoco_ida',
        type: punchType,
        status: exec.mode === 'simulado' ? 'simulado' : 'confirmado',
        note:
          exec.mode === 'simulado'
            ? 'Simulação programada executada em 2º plano'
            : exec.kind === 'lunch_return'
              ? 'Retorno automático do almoço (Nuvem 24h)'
              : 'Batida programada automática (Nuvem 24h)',
      };
      nextPunches = [rec, ...nextPunches];
      newlyAdded.push(rec);
      existingTimes.add(shortT);
    }

    if (Array.isArray(exec.portalPunches) && exec.portalPunches.length > 0) {
      const normalized = normalizePortalMarcacoes(exec.portalPunches);
      const extraRecords: PunchRecord[] = [];
      normalized.forEach((item, idx) => {
        if (!existingTimes.has(item.shortTime)) {
          existingTimes.add(item.shortTime);
          extraRecords.push({
            id: `punch-cloud-sync-${exec.executionId}-${idx}`,
            time: item.time,
            shortTime: item.shortTime,
            dateStr: exec.localDateStr,
            rawDate: exec.localRawDate,
            isLunch: item.isLunch,
            type: item.type,
            status: 'confirmado',
            note: 'Sincronizado do Portal (execução em nuvem)',
          });
        }
      });
      if (extraRecords.length > 0) {
        nextPunches = [...extraRecords.reverse(), ...nextPunches];
        newlyAdded.push(...extraRecords);
      }
    }
  }

  return {
    punches: nextPunches,
    newlyAdded,
    processedIds: [...processedSet],
  };
}

export interface ServerJobStatusSnapshot {
  jobId: string;
  enabled: boolean;
  targetEpoch: number;
  completedAt?: number;
}

/**
 * Reconciles local scheduled jobs with cloud server status & executions,
 * including recovering jobs that were prematurely flagged as offline-expired
 * during a mount/reconnect race before the server response arrived.
 */
export function reconcileScheduledJobsWithServer(
  localJobs: ScheduledPunchJob[],
  serverJobs: ServerJobStatusSnapshot[],
  executions: ServerAutoPunchExecution[]
): { jobs: ScheduledPunchJob[]; changed: boolean } {
  const serverMap = new Map(serverJobs.map((j) => [j.jobId, j]));
  const latestExecByJob = new Map<string, ServerAutoPunchExecution>();

  for (const ex of executions) {
    const prev = latestExecByJob.get(ex.jobId);
    if (!prev || ex.executedAtIso > prev.executedAtIso) {
      latestExecByJob.set(ex.jobId, ex);
    }
  }

  let changed = false;
  const nextJobs = localJobs.map((localJob) => {
    const srv = serverMap.get(localJob.id);
    const exec = latestExecByJob.get(localJob.id);

    const execEpoch = exec ? new Date(exec.executedAtIso).getTime() : NaN;
    const execMatchesCurrentOrRecentCycle =
      Boolean(exec) &&
      Number.isFinite(execEpoch) &&
      (Math.abs(execEpoch - localJob.targetEpoch) < 20 * 60 * 1000 ||
        execEpoch >= localJob.targetEpoch - 60_000);

    // 1. Direct execution receipt from server takes highest precedence
    if (exec && execMatchesCurrentOrRecentCycle) {
      const executedAt = exec.executedAtIso;
      if (exec.success) {
        if (localJob.recurrence === 'daily') {
          const nextEpoch =
            srv && srv.targetEpoch > localJob.targetEpoch + 60_000
              ? srv.targetEpoch
              : localJob.targetEpoch;
          if (
            localJob.status !== 'pending' ||
            !localJob.enabled ||
            localJob.lastError ||
            nextEpoch !== localJob.targetEpoch ||
            localJob.executedAt !== executedAt
          ) {
            changed = true;
            return {
              ...localJob,
              enabled: true,
              status: 'pending' as const,
              targetEpoch: nextEpoch,
              executedAt,
              lastRunDateRaw: exec.localRawDate || localJob.lastRunDateRaw,
              lastError: undefined,
            };
          }
          return localJob;
        }

        if (
          localJob.enabled ||
          localJob.status !== 'completed' ||
          localJob.lastError ||
          localJob.executedAt !== executedAt
        ) {
          changed = true;
          return {
            ...localJob,
            enabled: false,
            status: 'completed' as const,
            executedAt,
            lastRunDateRaw: exec.localRawDate || localJob.lastRunDateRaw,
            lastError: undefined,
          };
        }
        return localJob;
      }

      const failMsg = exec.error || 'Falha ao executar na nuvem.';
      if (localJob.status !== 'failed' || localJob.lastError !== failMsg) {
        changed = true;
        return {
          ...localJob,
          enabled: localJob.recurrence === 'daily' ? localJob.enabled : false,
          status: 'failed' as const,
          executedAt,
          lastError: failMsg,
        };
      }
      return localJob;
    }

    // 2. Server job completed flag (even if local tick marked it failed a moment earlier)
    if (srv && !srv.enabled && srv.completedAt) {
      const executedAt = new Date(srv.completedAt).toISOString();
      if (
        localJob.enabled ||
        localJob.status !== 'completed' ||
        Boolean(localJob.lastError)
      ) {
        changed = true;
        return {
          ...localJob,
          enabled: false,
          status: 'completed' as const,
          executedAt,
          lastError: undefined,
        };
      }
    }

    // 3. Daily schedule rolled forward on server
    if (
      srv &&
      localJob.recurrence === 'daily' &&
      srv.targetEpoch > localJob.targetEpoch + 60_000
    ) {
      changed = true;
      return {
        ...localJob,
        enabled: true,
        targetEpoch: srv.targetEpoch,
        status: 'pending' as const,
        lastError: undefined,
        executedAt: srv.completedAt
          ? new Date(srv.completedAt).toISOString()
          : localJob.executedAt,
      };
    }

    return localJob;
  });

  return { jobs: nextJobs, changed };
}

/**
 * Formats an epoch timestamp into local HH:MM string.
 */
export function formatEpochToHHMM(epochMs: number): string {
  return formatShortTime(new Date(epochMs));
}
