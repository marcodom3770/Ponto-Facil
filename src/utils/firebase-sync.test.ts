import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPunchEntryFields,
  buildScheduledJobFields,
  buildUserSettingsUpdateFields,
  formatFirebaseAuthErrorMessage,
  mergeRemoteJobsWithLocal,
  mergeRemotePunchesWithLocal,
  sanitizeFirestoreDocId,
} from './firebase-sync';
import { DEFAULT_OVERLAY_REMINDER_CONFIG } from './overlay-status';

test('sanitizeFirestoreDocId enforces ^[a-zA-Z0-9_-]+$ and 128-char cap', () => {
  assert.equal(sanitizeFirestoreDocId('punch:2026-12-02.08:00'), 'punch_2026-12-02_08_00');
  assert.equal(sanitizeFirestoreDocId('x'.repeat(300)).length, 128);
  assert.ok(sanitizeFirestoreDocId('   ').startsWith('item_'));
});

test('buildUserSettingsUpdateFields clamps workDays, lunchDuration, baseline, and themeColor to blueprint limits', () => {
  const payload = buildUserSettingsUpdateFields({
    workSchedule: {
      workDays: [1, 1, 2, 3, 9, -1, 4, 5, 6, 0],
      workStart: 'invalid',
      workEnd: '17:48',
      lunchDurationMinutes: 999,
      cltToleranceEnabled: true,
    },
    bancoBaseline: {
      initialMinutes: 120000,
      startDateRaw: 'bad-date',
    },
    autoLunchReturnEnabled: true,
    autoLunchReturnMode: 'real',
    overlayReminderConfig: DEFAULT_OVERLAY_REMINDER_CONFIG,
    themeColor: 'theme-color-name-way-too-long-for-blueprint-maxlength',
    isDarkMode: true,
  });

  assert.deepEqual(payload.workDays, [1, 2, 3, 4, 5, 6, 0]);
  assert.equal(payload.workDays.length <= 7, true);
  assert.equal(payload.workStart, '08:00');
  assert.equal(payload.lunchDurationMinutes, 240);
  assert.equal(payload.baselineInitialMinutes, 60000);
  assert.equal(payload.baselineStartDateRaw, '');
  assert.equal(payload.themeColor.length, 24);
});

test('buildPunchEntryFields & buildScheduledJobFields sanitize IDs, patterns, and maxLength bounds', () => {
  const punchPayload = buildPunchEntryFields(
    {
      id: 'punch:123.abc',
      time: '08:02:15',
      shortTime: '08:02',
      dateStr: '2 de dezembro de 2026',
      rawDate: '2026-12-02',
      isLunch: false,
      type: 'entrada',
      status: 'confirmado',
      note: 'N'.repeat(400),
    },
    'user_uid_123'
  );
  assert.equal(punchPayload.id, 'punch_123_abc');
  assert.equal(punchPayload.note?.length, 240);
  assert.match(punchPayload.rawDate, /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/);

  const jobPayload = buildScheduledJobFields(
    {
      id: 'job/1',
      targetTime: '12:25',
      label: 'L'.repeat(120),
      punchMode: 'real',
      recurrence: 'daily',
      enabled: true,
      targetEpoch: -50,
      status: 'pending',
    },
    'user_uid_123'
  );
  assert.equal(jobPayload.id, 'job_1');
  assert.equal(jobPayload.label?.length, 60);
  assert.equal(jobPayload.targetEpoch, 0);
});

test('mergeRemotePunchesWithLocal & mergeRemoteJobsWithLocal deduplicate without data loss', () => {
  const mergedPunches = mergeRemotePunchesWithLocal(
    [
      {
        id: 'local-1',
        time: '08:00:00',
        shortTime: '08:00',
        dateStr: '2026-12-02',
        rawDate: '2026-12-02',
        isLunch: false,
        type: 'entrada',
        status: 'confirmado',
      },
      {
        id: 'local-2',
        time: '11:25:00',
        shortTime: '11:25',
        dateStr: '2026-12-02',
        rawDate: '2026-12-02',
        isLunch: true,
        type: 'almoco_ida',
        status: 'confirmado',
      },
    ],
    [
      {
        id: 'remote-1',
        time: '08:00:00',
        shortTime: '08:00',
        dateStr: '2026-12-02',
        rawDate: '2026-12-02',
        isLunch: false,
        type: 'entrada',
        status: 'confirmado',
      },
    ]
  );
  assert.equal(mergedPunches.length, 2);

  const mergedJobs = mergeRemoteJobsWithLocal(
    [
      {
        id: 'j1',
        targetTime: '12:25',
        label: 'Volta Almoço',
        punchMode: 'real',
        recurrence: 'daily',
        enabled: true,
        targetEpoch: 1000,
        status: 'pending',
      },
    ],
    [
      {
        id: 'j1',
        targetTime: '12:25',
        label: 'Volta Almoço Atualizada',
        punchMode: 'real',
        recurrence: 'daily',
        enabled: true,
        targetEpoch: 2000,
        status: 'completed',
      },
    ]
  );
  assert.equal(mergedJobs.length, 1);
  assert.equal(mergedJobs[0].status, 'completed');
});

test('formatFirebaseAuthErrorMessage provides actionable Portuguese guidance for unauthorized-domain and popup-blocked', () => {
  const unauthMsg = formatFirebaseAuthErrorMessage(
    { code: 'auth/unauthorized-domain', message: 'Firebase: Error (auth/unauthorized-domain).' },
    'ponto-facil-production-1572908a.up.railway.app'
  );
  assert.match(unauthMsg, /ponto-facil-production-1572908a\.up\.railway\.app/);
  assert.match(unauthMsg, /Domínios autorizados/);

  const popupMsg = formatFirebaseAuthErrorMessage({ code: 'auth/popup-blocked' });
  assert.match(popupMsg, /pop-ups/i);
});
