import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceJobAfterExecution,
  computeNextScheduledEpoch,
  formatScheduleCountdown,
  isScheduledJobExpired,
  isValidHHMM,
  reconcileServerExecutions,
  ScheduledPunchJob,
  ServerAutoPunchExecution,
  shouldTriggerAutoLunchReturn,
  shouldTriggerScheduledJob,
} from './auto-scheduler';
import { PunchRecord } from './punch-rules';

test('isValidHHMM validates 24h HH:MM strings accurately', () => {
  assert.equal(isValidHHMM('08:00'), true);
  assert.equal(isValidHHMM('12:35'), true);
  assert.equal(isValidHHMM('23:59'), true);
  assert.equal(isValidHHMM('24:00'), false);
  assert.equal(isValidHHMM('8:00'), false);
  assert.equal(isValidHHMM('12:60'), false);
});

test('computeNextScheduledEpoch picks today when future and rolls to tomorrow when past or already executed today', () => {
  const now = new Date(2026, 10, 17, 11, 0, 0, 0);

  const futureToday = computeNextScheduledEpoch('12:30', now);
  assert.equal(futureToday.isTomorrow, false);
  assert.equal(new Date(futureToday.targetEpoch).getDate(), 17);
  assert.equal(new Date(futureToday.targetEpoch).getHours(), 12);
  assert.equal(new Date(futureToday.targetEpoch).getMinutes(), 30);

  const pastToday = computeNextScheduledEpoch('09:15', now);
  assert.equal(pastToday.isTomorrow, true);
  assert.equal(new Date(pastToday.targetEpoch).getDate(), 18);

  const ranTodayAlready = computeNextScheduledEpoch('12:30', now, '2026-11-17');
  assert.equal(ranTodayAlready.isTomorrow, true);
  assert.equal(new Date(ranTodayAlready.targetEpoch).getDate(), 18);
});

test('shouldTriggerScheduledJob enforces pending status, due window, and offline grace limit', () => {
  const target = new Date(2026, 10, 17, 12, 0, 0, 0).getTime();
  const job: ScheduledPunchJob = {
    id: 'job-1',
    enabled: true,
    targetTime: '12:00',
    targetEpoch: target,
    recurrence: 'once',
    punchMode: 'real',
    status: 'pending',
  };

  assert.equal(shouldTriggerScheduledJob(job, target - 1000), false);
  assert.equal(shouldTriggerScheduledJob(job, target), true);
  assert.equal(shouldTriggerScheduledJob(job, target + 120_000), true); // 2 min offline catch-up
  assert.equal(shouldTriggerScheduledJob(job, target + 6 * 60_000), false); // expired past 5m grace
  assert.equal(isScheduledJobExpired(job, target + 6 * 60_000), true);
  assert.equal(shouldTriggerScheduledJob({ ...job, enabled: false }, target), false);
  assert.equal(shouldTriggerScheduledJob({ ...job, status: 'completed' }, target), false);
});

test('advanceJobAfterExecution handles once vs daily recurrence properly', () => {
  const execDate = new Date(2026, 10, 17, 12, 0, 2, 0);
  const onceJob: ScheduledPunchJob = {
    id: 'once-1',
    enabled: true,
    targetTime: '12:00',
    targetEpoch: new Date(2026, 10, 17, 12, 0, 0, 0).getTime(),
    recurrence: 'once',
    punchMode: 'real',
    status: 'pending',
  };

  const nextOnce = advanceJobAfterExecution(onceJob, execDate, true);
  assert.equal(nextOnce.enabled, false);
  assert.equal(nextOnce.status, 'completed');
  assert.equal(nextOnce.lastRunDateRaw, '2026-11-17');

  const dailyJob: ScheduledPunchJob = {
    ...onceJob,
    id: 'daily-1',
    recurrence: 'daily',
  };
  const nextDaily = advanceJobAfterExecution(dailyJob, execDate, true);
  assert.equal(nextDaily.enabled, true);
  assert.equal(nextDaily.status, 'pending');
  assert.equal(nextDaily.lastRunDateRaw, '2026-11-17');
  assert.equal(new Date(nextDaily.targetEpoch).getDate(), 18);
});

test('shouldTriggerAutoLunchReturn respects optional toggle strictly', () => {
  assert.equal(shouldTriggerAutoLunchReturn(true, 0, { autoLunchReturnEnabled: true }), true);
  assert.equal(shouldTriggerAutoLunchReturn(true, 1, { autoLunchReturnEnabled: true }), false);
  assert.equal(shouldTriggerAutoLunchReturn(true, 0, { autoLunchReturnEnabled: false }), false);
  assert.equal(shouldTriggerAutoLunchReturn(false, 0, { autoLunchReturnEnabled: true }), false);
});

test('formatScheduleCountdown renders seconds, minutes, and hours clearly', () => {
  const base = 1_700_000_000_000;
  assert.equal(formatScheduleCountdown(base, base), 'agora');
  assert.equal(formatScheduleCountdown(base + 35_000, base), 'em 35s');
  assert.equal(formatScheduleCountdown(base + 5 * 60_000, base), 'em 5 min');
  assert.equal(formatScheduleCountdown(base + 90 * 60_000, base), 'em 1h 30m');
});

test('reconcileServerExecutions merges cloud-recorded punches without duplicating existing slots', () => {
  const existing: PunchRecord[] = [
    {
      id: 'punch-1',
      time: '08:00:00',
      shortTime: '08:00',
      dateStr: '17 de novembro de 2026 - ter',
      rawDate: '2026-11-17',
      isLunch: false,
      type: 'entrada',
      status: 'confirmado',
    },
  ];

  const execs: ServerAutoPunchExecution[] = [
    {
      executionId: 'exec-1',
      jobId: 'job-1',
      kind: 'scheduled',
      executedAtIso: '2026-11-17T15:00:02.000Z',
      localTimeStr: '12:00:02',
      localShortTime: '12:00',
      localDateStr: '17 de novembro de 2026 - ter',
      localRawDate: '2026-11-17',
      mode: 'real',
      success: true,
    },
    {
      executionId: 'exec-dup',
      jobId: 'job-0',
      kind: 'scheduled',
      executedAtIso: '2026-11-17T11:00:00.000Z',
      localTimeStr: '08:00:00',
      localShortTime: '08:00',
      localDateStr: '17 de novembro de 2026 - ter',
      localRawDate: '2026-11-17',
      mode: 'real',
      success: true,
    },
  ];

  const firstPass = reconcileServerExecutions(existing, execs, []);
  assert.equal(firstPass.newlyAdded.length, 1);
  assert.equal(firstPass.newlyAdded[0].shortTime, '12:00');
  assert.equal(firstPass.newlyAdded[0].type, 'almoco_ida');
  assert.equal(firstPass.punches.length, 2);

  // Re-running with processedIds should be a clean no-op
  const secondPass = reconcileServerExecutions(
    firstPass.punches,
    execs,
    firstPass.processedIds
  );
  assert.equal(secondPass.newlyAdded.length, 0);
  assert.equal(secondPass.punches.length, 2);
});

test('isValidCloudServerUrl and buildCloudApiUrl validate HTTPS/localhost and prevent unsafe protocols', async () => {
  const { isValidCloudServerUrl, buildCloudApiUrl } = await import('./auto-scheduler');
  assert.equal(isValidCloudServerUrl(''), true);
  assert.equal(isValidCloudServerUrl('https://meu-servidor.onrender.com'), true);
  assert.equal(isValidCloudServerUrl('http://localhost:3000'), true);
  assert.equal(isValidCloudServerUrl('http://evil.example.com'), false);
  assert.equal(isValidCloudServerUrl('javascript:alert(1)'), false);

  assert.equal(buildCloudApiUrl('/api/auto-punch/status', ''), '/api/auto-punch/status');
  assert.equal(
    buildCloudApiUrl('/api/auto-punch/status', 'https://meu-servidor.onrender.com/'),
    'https://meu-servidor.onrender.com/api/auto-punch/status'
  );
  assert.equal(
    buildCloudApiUrl('/api/auto-punch/status', 'javascript:alert(1)'),
    '/api/auto-punch/status'
  );
});

test('reconcileScheduledJobsWithServer recovers a job prematurely marked offline-failed when cloud executed it', async () => {
  const { reconcileScheduledJobsWithServer } = await import('./auto-scheduler');
  const targetEpoch = new Date('2026-12-01T16:35:00.000Z').getTime();

  const localExpiredPrematurely: ScheduledPunchJob[] = [
    {
      id: 'sched-1335',
      enabled: false,
      targetTime: '13:35',
      targetEpoch,
      recurrence: 'once',
      punchMode: 'simulado',
      label: 'Saída',
      status: 'failed',
      lastError: 'Sem internet durante a janela de 5 min após o horário programado.',
    },
  ];

  const serverJobs = [
    {
      jobId: 'sched-1335',
      enabled: false,
      targetEpoch,
      completedAt: targetEpoch + 4000,
    },
  ];

  const executions: ServerAutoPunchExecution[] = [
    {
      executionId: 'srv-1335',
      jobId: 'sched-1335',
      kind: 'scheduled',
      executedAtIso: new Date(targetEpoch + 4000).toISOString(),
      localTimeStr: '13:35:04',
      localShortTime: '13:35',
      localDateStr: '01 de dezembro de 2026 - ter',
      localRawDate: '2026-12-01',
      mode: 'simulado',
      success: true,
    },
  ];

  const result = reconcileScheduledJobsWithServer(localExpiredPrematurely, serverJobs, executions);
  assert.equal(result.changed, true);
  assert.equal(result.jobs[0].enabled, false);
  assert.equal(result.jobs[0].status, 'completed');
  assert.equal(result.jobs[0].lastError, undefined);
  assert.equal(typeof result.jobs[0].executedAt, 'string');
});
