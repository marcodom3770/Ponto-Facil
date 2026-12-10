import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_OVERLAY_REMINDER_CONFIG,
  HOURLY_BANK_REMINDER_MS,
  calculateLiveBankOfHoursMinutes,
  calculateLiveOverlaySnapshot,
  evaluateOverlayReminderTriggers,
  formatBankHourPushBody,
  projectClosedAppBankMinutes,
} from './overlay-status';
import { BancoDeHorasBaselineConfig, PunchRecord, WorkScheduleConfig } from './punch-rules';
import { buildAndroidNativeWrapperZip } from './android-wrapper';

const SCHEDULE: WorkScheduleConfig = {
  workDays: [1, 2, 3, 4, 5],
  workStart: '08:00',
  workEnd: '17:30', // 8h30 expected with 60min lunch = 510 minutes
  lunchDurationMinutes: 60,
};

const BASELINE: BancoDeHorasBaselineConfig = {
  initialMinutes: 60, // +1h00 baseline
  startDateRaw: '2026-12-01',
};

function makePunch(
  id: string,
  rawDate: string,
  shortTime: string,
  type: PunchRecord['type']
): PunchRecord {
  return {
    id,
    rawDate,
    dateStr: rawDate,
    shortTime,
    time: `${shortTime}:00`,
    isLunch: type === 'almoco_ida',
    type,
    status: 'confirmado',
  };
}

test('calculateLiveOverlaySnapshot tracks active lunch countdown and ongoing workload progress', () => {
  // Wednesday 2026-12-02 12:05:00 local time
  const nowDate = new Date(2026, 11, 2, 12, 5, 0);
  const lunchStartEpoch = new Date(2026, 11, 2, 11, 25, 0).getTime();
  const lunchTargetEpoch = new Date(2026, 11, 2, 12, 25, 0).getTime();

  const todayPunches = [
    makePunch('1', '2026-12-02', '08:00', 'entrada'),
    makePunch('2', '2026-12-02', '11:25', 'almoco_ida'),
  ];

  const snap = calculateLiveOverlaySnapshot({
    punches: todayPunches,
    todayPunches,
    schedule: SCHEDULE,
    baseline: BASELINE,
    nowDate,
    lunchActive: true,
    lunchStartEpoch,
    lunchTargetEpoch,
    lunchDurationMinutes: 60,
    expectedLunchEndStr: '12:25',
  });

  assert.equal(snap.lunchStatus, 'active');
  assert.equal(snap.lunchRemainingSeconds, 20 * 60);
  assert.equal(snap.lunchTargetTimeShort, '12:25');
  assert.equal(snap.workedMinutes, 205); // 08:00 -> 11:25 = 3h25
  assert.equal(snap.expectedMinutes, 510);
  assert.equal(snap.isWorkloadReached, false);
  assert.equal(snap.shiftActiveNow, false);
  assert.equal(snap.workloadTargetEpoch, null);
  assert.match(snap.lunchStatusText, /Volta 12:25/);
});

test('calculateLiveOverlaySnapshot marks lunch due at 00:00 and projects live workload & bank during active afternoon shift', () => {
  // Lunch expired 10s ago
  const lunchStartEpoch = new Date(2026, 11, 2, 11, 25, 0).getTime();
  const lunchTargetEpoch = new Date(2026, 11, 2, 12, 25, 0).getTime();
  const lunchDueSnap = calculateLiveOverlaySnapshot({
    punches: [
      makePunch('1', '2026-12-02', '08:00', 'entrada'),
      makePunch('2', '2026-12-02', '11:25', 'almoco_ida'),
    ],
    todayPunches: [
      makePunch('1', '2026-12-02', '08:00', 'entrada'),
      makePunch('2', '2026-12-02', '11:25', 'almoco_ida'),
    ],
    schedule: SCHEDULE,
    baseline: BASELINE,
    nowDate: new Date(lunchTargetEpoch + 10_000),
    lunchActive: true,
    lunchStartEpoch,
    lunchTargetEpoch,
    lunchDurationMinutes: 60,
    expectedLunchEndStr: '12:25',
  });
  assert.equal(lunchDueSnap.lunchStatus, 'due');
  assert.match(lunchDueSnap.lunchStatusText, /AGORA!/);

  // Active shift at 17:35 after 08:00-11:25 (205m) + 12:25-17:35 (310m) = 515m > 510m expected
  const allPunches = [
    makePunch('1', '2026-12-02', '08:00', 'entrada'),
    makePunch('2', '2026-12-02', '11:25', 'almoco_ida'),
    makePunch('3', '2026-12-02', '12:25', 'almoco_volta'),
  ];
  const at1735 = new Date(2026, 11, 2, 17, 35, 0);
  const reachedSnap = calculateLiveOverlaySnapshot({
    punches: allPunches,
    todayPunches: allPunches,
    schedule: SCHEDULE,
    baseline: BASELINE,
    nowDate: at1735,
    lunchActive: false,
  });

  assert.equal(reachedSnap.isWorkloadReached, true);
  assert.equal(reachedSnap.workloadPercent, 100);
  assert.equal(reachedSnap.workedMinutes, 515);
  assert.equal(reachedSnap.todayDeltaMinutes, 5);
  // +60 baseline + 5 today = +65m -> +01h 05m
  assert.equal(
    calculateLiveBankOfHoursMinutes(allPunches, SCHEDULE, BASELINE, at1735),
    65
  );
  assert.equal(reachedSnap.liveBankFormatted, '+01h 05m');
});

test('calculateLiveOverlaySnapshot masks times and bank totals when privacyMode is enabled', () => {
  const nowDate = new Date(2026, 11, 2, 14, 0, 0);
  const punches = [
    makePunch('1', '2026-12-02', '08:00', 'entrada'),
    makePunch('2', '2026-12-02', '11:25', 'almoco_ida'),
    makePunch('3', '2026-12-02', '12:25', 'almoco_volta'),
  ];
  const snap = calculateLiveOverlaySnapshot({
    punches,
    todayPunches: punches,
    schedule: SCHEDULE,
    baseline: BASELINE,
    nowDate,
    privacyMode: true,
  });
  assert.equal(snap.liveBankFormatted, '••h ••m');
  assert.equal(snap.todayDeltaFormatted, '••h ••m');
  assert.match(snap.lunchStatusText, /••:••/);
});

test('evaluateOverlayReminderTriggers handles workload alert once/day and 1-hour bank cadence', () => {
  const nowMs = new Date(2026, 11, 2, 17, 35, 0).getTime();
  const reachedPunches = [
    makePunch('1', '2026-12-02', '08:00', 'entrada'),
    makePunch('2', '2026-12-02', '11:25', 'almoco_ida'),
    makePunch('3', '2026-12-02', '12:25', 'almoco_volta'),
  ];
  const snap = calculateLiveOverlaySnapshot({
    punches: reachedPunches,
    todayPunches: reachedPunches,
    schedule: SCHEDULE,
    baseline: BASELINE,
    nowDate: new Date(nowMs),
  });

  // 1. Fresh config initializes hourly anchor without immediately firing hourly push
  const initEval = evaluateOverlayReminderTriggers({
    snapshot: snap,
    config: DEFAULT_OVERLAY_REMINDER_CONFIG,
    nowMs,
    todayRaw: '2026-12-02',
  });
  assert.equal(initEval.shouldInitializeHourlyAnchor, true);
  assert.equal(initEval.shouldFireHourlyBankAlert, false);
  assert.equal(initEval.shouldFireWorkloadAlert, true);

  // 2. After 60 minutes, hourly bank reminder fires and workload alert does not repeat on same day
  const oneHourLaterEval = evaluateOverlayReminderTriggers({
    snapshot: snap,
    config: {
      ...DEFAULT_OVERLAY_REMINDER_CONFIG,
      lastWorkloadAlertDateRaw: '2026-12-02',
      lastHourlyBankReminderEpoch: nowMs - HOURLY_BANK_REMINDER_MS,
    },
    nowMs,
    todayRaw: '2026-12-02',
  });
  assert.equal(oneHourLaterEval.shouldFireWorkloadAlert, false);
  assert.equal(oneHourLaterEval.shouldFireHourlyBankAlert, true);
  assert.equal(oneHourLaterEval.hourlyRemainingSeconds, 0);
});

test('projectClosedAppBankMinutes and formatBankHourPushBody accurately project elapsed shift time', () => {
  const syncEpoch = Date.UTC(2026, 11, 2, 16, 0, 0);
  const oneHourLater = syncEpoch + 60 * 60_000;
  const projected = projectClosedAppBankMinutes({
    liveBankAtSyncMinutes: 30,
    syncedAtEpoch: syncEpoch,
    shiftActiveNow: true,
    nowMs: oneHourLater,
  });
  assert.equal(projected, 90);

  const pushCopy = formatBankHourPushBody({
    projectedBankMinutes: projected,
    shiftActiveNow: true,
    expectedMinutesToday: 510,
    workedMinutesAtSync: 300,
    syncedAtEpoch: syncEpoch,
    nowMs: oneHourLater,
  });
  assert.match(pushCopy.title, /\+01h 30m/);
  assert.match(pushCopy.body, /06h 00m \/ 08h 30m/);
});

test('calculateLiveOverlaySnapshot stays in standby before first punch and recalculates remaining workload after lunch return', () => {
  const beforeFirst = calculateLiveOverlaySnapshot({
    punches: [],
    todayPunches: [],
    schedule: SCHEDULE,
    baseline: BASELINE,
    nowDate: new Date(2026, 11, 2, 7, 45, 0),
  });
  assert.equal(beforeFirst.hasFirstPunchToday, false);
  assert.equal(beforeFirst.remainingWorkFormatted, 'Aguardando 1ª marcação');

  const standbyEval = evaluateOverlayReminderTriggers({
    snapshot: beforeFirst,
    config: DEFAULT_OVERLAY_REMINDER_CONFIG,
    nowMs: new Date(2026, 11, 2, 7, 45, 0).getTime(),
    todayRaw: '2026-12-02',
  });
  assert.equal(standbyEval.shouldInitializeHourlyAnchor, false);
  assert.equal(standbyEval.shouldFireHourlyBankAlert, false);
  assert.equal(standbyEval.shouldFireWorkloadAlert, false);

  // Returned from lunch early (12:15 instead of 12:25) after 08:00-11:25 (205m worked, 305m remaining)
  const afterLunchReturn = [
    makePunch('1', '2026-12-02', '08:00', 'entrada'),
    makePunch('2', '2026-12-02', '11:25', 'almoco_ida'),
    makePunch('3', '2026-12-02', '12:15', 'almoco_volta'),
  ];
  const at1225 = calculateLiveOverlaySnapshot({
    punches: afterLunchReturn,
    todayPunches: afterLunchReturn,
    schedule: SCHEDULE,
    baseline: BASELINE,
    nowDate: new Date(2026, 11, 2, 12, 25, 0),
    lunchActive: false,
  });
  // Worked = 205 + 10 = 215m; remaining = 510 - 215 = 295m (04h 55m); exit = 12:25 + 4h55m = 17:20
  assert.equal(at1225.hasFirstPunchToday, true);
  assert.equal(at1225.remainingWorkMinutes, 295);
  assert.equal(at1225.remainingWorkFormatted, 'Falta 04h 55m');
  assert.equal(at1225.predictedExitTimeShort, '17:20');
});

test('buildAndroidNativeWrapperZip includes OverlayStatusService and StatusAlarmReceiver for system overlay', () => {
  const zipBuf = buildAndroidNativeWrapperZip('https://pontofacil.example.com');
  assert.ok(zipBuf.length > 5000);
  const zipStr = zipBuf.toString('utf8');
  assert.ok(zipStr.includes('OverlayStatusService.kt'));
  assert.ok(zipStr.includes('StatusAlarmReceiver.kt'));
  assert.ok(zipStr.includes('AndroidManifest.xml'));
});
