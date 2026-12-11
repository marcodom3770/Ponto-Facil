import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceCompanionStateOneMinute,
  applyCloudPunchToCompanionState,
  COMPANION_AUTO_SYNC_INTERVAL_MS,
  computeCompanionAutoSyncStatus,
  generateCompanionCode,
  isCompanionHandlingNotifications,
  mergeCompanionState,
  normalizeCompanionCode,
  parseStoredCredentialsJson,
  rolloverCompanionStateForNewDay,
  sanitizeWebAppUrl,
  shouldStayInCompanionStandby,
  shouldTriggerLunchOverlay,
} from './companion-bridge.ts';

test('normalizeCompanionCode and generateCompanionCode produce safe uppercase pairing keys', () => {
  assert.equal(normalizeCompanionCode(' pf-482190! '), 'PF-482190');
  assert.equal(normalizeCompanionCode('ab'), '');
  assert.match(generateCompanionCode(), /^PF-\d{6}$/);
});

test('sanitizeWebAppUrl blocks javascript: / malformed URLs and preserves valid HTTPS origins', () => {
  assert.equal(
    sanitizeWebAppUrl('https://ponto-facil-production-1572908a.up.railway.app/'),
    'https://ponto-facil-production-1572908a.up.railway.app'
  );
  assert.equal(sanitizeWebAppUrl('javascript:alert(1)', 'https://fallback.app'), 'https://fallback.app');
});

test('mergeCompanionState enforces standby until first punch, merges overlayMode & theme, and dismisses lunch overlay after return punch', () => {
  // 1. Standby before 1st punch of the day
  const standby = mergeCompanionState(undefined, {
    code: 'PF-123456',
    webAppUrl: 'https://ponto.app',
    hasFirstPunchToday: false,
    lunchActive: false,
    overlayMode: 'simplified',
    theme: {
      themeColor: 'cyan',
      themeName: 'Ciano',
      accentHex: '#22d3ee',
      accentFgHex: '#083344',
      bgHex: '#07090d',
      surfaceHex: '#11141c',
      surfaceMutedHex: '#181d28',
      textHex: '#f8fafc',
      textSecondaryHex: '#cbd5e1',
      isDarkMode: true,
      backgroundStyle: 'color_rain',
      radiusStyle: 'soft',
      backdropSpeed: 'fast',
    },
  });
  assert.equal(standby.eventSeq, 1);
  assert.equal(shouldStayInCompanionStandby(standby), true);
  assert.equal(shouldTriggerLunchOverlay(standby), false);
  assert.equal(standby.overlayMode, 'simplified');
  assert.equal(standby.theme.accentHex, '#22d3ee');
  assert.equal(standby.theme.backgroundStyle, 'color_rain');
  assert.equal(standby.autoSyncStatus, 'standby');

  // 2. Active shift & automatic lunch confirmed -> lunch overlay opens
  const lunch = mergeCompanionState(standby, {
    code: 'PF-123456',
    hasFirstPunchToday: true,
    lunchActive: true,
    lunchStartEpoch: 1000,
    lunchTargetEpoch: 3601000,
    expectedLunchEndStr: '13:00:00',
    remainingWorkMinutes: 288,
    remainingWorkText: 'Falta 04h 48m (após retorno)',
    predictedExitStr: '17:48',
  });
  assert.equal(shouldStayInCompanionStandby(lunch), false);
  assert.equal(shouldTriggerLunchOverlay(lunch), true);
  assert.equal(lunch.overlayMode, 'simplified');
  assert.equal(lunch.theme.backgroundStyle, 'color_rain');
  assert.equal(lunch.autoSyncStatus, 'active_1m');

  // 3. Return punch confirmed -> lunchActive turns false and overlay dismisses
  const returned = mergeCompanionState(lunch, {
    code: 'PF-123456',
    lastCompanionAckEpoch: 99999,
    lastCompanionDeviceLabel: 'Android Companion',
    lunchActive: false,
    lunchTargetEpoch: null,
    remainingWorkMinutes: 275,
    remainingWorkText: 'Falta 04h 35m',
    predictedExitStr: '17:35',
  });
  assert.equal(returned.eventSeq, 3);
  assert.equal(returned.lastCompanionAckEpoch, 99999);
  assert.equal(shouldTriggerLunchOverlay(returned), false);
  assert.equal(returned.remainingWorkText, 'Falta 04h 35m');
});

test('1-minute companion auto-sync lifecycle: standby -> active 60s ticks -> stops on saida -> resets next day', () => {
  const t0 = 1_765_364_400_000; // Base epoch

  // 1. Standby before 1st punch: must NOT auto-tick
  const standby = mergeCompanionState(
    undefined,
    {
      code: 'PF-555000',
      dateRaw: '2026-12-10',
      timeZone: 'America/Sao_Paulo',
      hasFirstPunchToday: false,
      expectedMinutes: 528,
      workedMinutes: 0,
      remainingWorkMinutes: 528,
      shiftActiveNow: false,
    },
    { nowMs: t0 }
  );
  assert.equal(computeCompanionAutoSyncStatus(standby), 'standby');
  assert.equal(advanceCompanionStateOneMinute(standby, t0 + 120_000), null);

  // 2. First punch recorded: transitions to active_1m, does not fire before 60s
  const active = mergeCompanionState(
    standby,
    {
      code: 'PF-555000',
      dateRaw: '2026-12-10',
      hasFirstPunchToday: true,
      shiftActiveNow: true,
      shiftEndedToday: false,
      lastPunchType: 'entrada',
      lastPunchShortTime: '08:00',
      todayPunchesSummary: '08:00',
      expectedMinutes: 528,
      workedMinutes: 10,
      remainingWorkMinutes: 518,
      predictedExitStr: '17:48',
      anchorEpoch: t0,
      anchorWorkedMinutes: 10,
      anchorLiveBankMinutes: 120,
      anchorTodayDeltaMinutes: -518,
      bankText: '+02h 00m (-08h 38m)',
    },
    { nowMs: t0 }
  );
  assert.equal(active.autoSyncStatus, 'active_1m');
  assert.equal(advanceCompanionStateOneMinute(active, t0 + 59_000), null);

  // 3. At +60s while Web App is closed -> advances workedMinutes, remaining, bankText
  const tick1 = advanceCompanionStateOneMinute(active, t0 + COMPANION_AUTO_SYNC_INTERVAL_MS);
  assert.ok(tick1);
  assert.equal(tick1.workedMinutes, 11);
  assert.equal(tick1.remainingWorkMinutes, 517);
  assert.equal(tick1.remainingWorkText, 'Falta 08h 37m');
  assert.equal(tick1.bankText, '+02h 01m (-08h 37m)');
  assert.equal(tick1.eventSeq, active.eventSeq + 1);
  assert.equal(tick1.lastAutoSyncEpoch, t0 + COMPANION_AUTO_SYNC_INTERVAL_MS);

  // 4. Clocked out (`saida`): stops 1-minute auto-sync completely
  const ended = mergeCompanionState(
    tick1,
    {
      code: 'PF-555000',
      hasFirstPunchToday: true,
      shiftActiveNow: false,
      shiftEndedToday: true,
      lastPunchType: 'saida',
      lastPunchShortTime: '17:48',
      todayPunchesSummary: '08:00 · 12:00 · 13:00 · 17:48',
      workedMinutes: 528,
      remainingWorkMinutes: 0,
      workloadPercent: 100,
      workloadReached: true,
    },
    { nowMs: t0 + 180_000 }
  );
  assert.equal(ended.autoSyncStatus, 'stopped_after_exit');
  assert.equal(advanceCompanionStateOneMinute(ended, t0 + 600_000), null);

  // 5. Next calendar day rollover -> resets into standby until tomorrow's 1st punch
  const rolled = rolloverCompanionStateForNewDay(ended, '2026-12-11', t0 + 86_400_000);
  assert.equal(rolled.dateRaw, '2026-12-11');
  assert.equal(rolled.hasFirstPunchToday, false);
  assert.equal(rolled.shiftEndedToday, false);
  assert.equal(rolled.autoSyncStatus, 'standby');
  assert.equal(rolled.todayPunchesSummary, 'Sem batidas hoje');
  assert.equal(advanceCompanionStateOneMinute(rolled, t0 + 86_520_000), null);

  // 6. Next day's 1st punch arrives from cloud auto-punch -> resumes active_1m!
  const nextDayFirst = applyCloudPunchToCompanionState(rolled, {
    punchTimes: ['08:00'],
    localShortTime: '08:00',
    localRawDate: '2026-12-11',
    kind: 'scheduled',
    nowMs: t0 + 86_600_000,
  });
  assert.equal(nextDayFirst.hasFirstPunchToday, true);
  assert.equal(nextDayFirst.autoSyncStatus, 'active_1m');
  assert.equal(nextDayFirst.lastPunchType, 'entrada');

  // 7. 4th punch on cloud auto-punch -> stops again!
  const nextDayExit = applyCloudPunchToCompanionState(nextDayFirst, {
    punchTimes: ['08:00', '12:00', '13:00', '17:48'],
    localShortTime: '17:48',
    localRawDate: '2026-12-11',
    kind: 'scheduled',
    nowMs: t0 + 90_000_000,
  });
  assert.equal(nextDayExit.lastPunchType, 'saida');
  assert.equal(nextDayExit.autoSyncStatus, 'stopped_after_exit');
  assert.equal(advanceCompanionStateOneMinute(nextDayExit, t0 + 90_120_000), null);
});

test('mergeCompanionState preserves eventSeq and auto-sync timestamps on companion ACK updates', () => {
  const t0 = 1_765_364_400_000;
  const active = mergeCompanionState(
    undefined,
    {
      code: 'PF-111222',
      hasFirstPunchToday: true,
      shiftActiveNow: true,
      workedMinutes: 30,
      expectedMinutes: 528,
    },
    { nowMs: t0 }
  );

  const acked = mergeCompanionState(
    active,
    {
      code: 'PF-111222',
      lastCompanionAckEpoch: t0 + 25_000,
      lastCompanionDeviceLabel: 'Xiaomi Redmi',
    },
    { preserveSyncTimestamps: true, nowMs: t0 + 25_000 }
  );

  assert.equal(acked.eventSeq, active.eventSeq);
  assert.equal(acked.updatedAtEpoch, active.updatedAtEpoch);
  assert.equal(acked.lastAutoSyncEpoch, active.lastAutoSyncEpoch);
  assert.equal(acked.lastCompanionAckEpoch, t0 + 25_000);
  assert.equal(acked.lastCompanionDeviceLabel, 'Xiaomi Redmi');
});

test('isCompanionHandlingNotifications suppresses web notifications only when companion is active and suppression is enabled', () => {
  const now = 1_700_000_000_000;
  assert.equal(
    isCompanionHandlingNotifications({
      lastAckEpoch: now - 30_000,
      suppressWebWhenCompanionActive: true,
      nowMs: now,
    }),
    true
  );
  assert.equal(
    isCompanionHandlingNotifications({
      lastAckEpoch: now - 10 * 60_000,
      sseConnected: false,
      suppressWebWhenCompanionActive: true,
      nowMs: now,
    }),
    false
  );
  assert.equal(
    isCompanionHandlingNotifications({
      lastAckEpoch: now - 10_000,
      suppressWebWhenCompanionActive: false,
      nowMs: now,
    }),
    false
  );
  assert.equal(
    isCompanionHandlingNotifications({
      lastAckEpoch: null,
      sseConnected: true,
      suppressWebWhenCompanionActive: true,
      nowMs: now,
    }),
    true
  );
});

test('buildAndroidNativeWrapperZip generates pure-native Kotlin Companion with seeded theme and zero WebView', async () => {
  const zlib = await import('node:zlib');
  const { buildAndroidNativeWrapperZip } = await import('./android-wrapper.ts');
  const buf = buildAndroidNativeWrapperZip('https://ponto.app', 'PF-777888', {
    themeColor: 'magenta',
    themeName: 'Magenta',
    accentHex: '#e879f9',
    accentFgHex: '#09090b',
    bgHex: '#07090d',
    surfaceHex: '#11141c',
    surfaceMutedHex: '#181d28',
    textHex: '#f8fafc',
    textSecondaryHex: '#cbd5e1',
    isDarkMode: true,
    backgroundStyle: 'color_rain',
    radiusStyle: 'soft',
    backdropSpeed: 'fast',
  });

  // Walk PKZIP local file headers (0x04034b50) and inflate compressed entries
  const files = new Map<string, string>();
  let offset = 0;
  while (offset + 30 <= buf.length && buf.readUInt32LE(offset) === 0x04034b50) {
    const method = buf.readUInt16LE(offset + 8);
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;
    const rawSlice = buf.subarray(dataStart, dataStart + compSize);
    const content =
      method === 8
        ? zlib.inflateRawSync(rawSlice).toString('utf8')
        : rawSlice.toString('utf8');
    files.set(name, content);
    offset = dataStart + compSize;
  }

  const allText = Array.from(files.values()).join('\n');
  assert.ok(files.size >= 16);
  assert.ok(allText.includes('PF-777888'));
  assert.ok(allText.includes('CompanionBackdropView'));
  assert.ok(allText.includes('ACTION_DISMISS_LUNCH'));
  assert.ok(allText.includes('/api/companion/preferences'));
  assert.ok(allText.includes('#e879f9'));
  assert.ok(allText.includes('color_rain'));
  assert.equal(allText.includes('android.webkit.WebView'), false);
  assert.equal(allText.includes('@drawable/widget_bg'), false);

  // Verify reliability, shift-end notification dismissal, ultra-compact simplified overlay, and browser tab reuse fixes
  const manifest = files.get('PontoFacilAndroid/app/src/main/AndroidManifest.xml') || '';
  assert.ok(manifest.includes('android.permission.ACCESS_NETWORK_STATE'));
  assert.ok(manifest.includes('android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE'));
  assert.ok(manifest.includes('.SyncWatchdogReceiver'));

  const watchdog = files.get('PontoFacilAndroid/app/src/main/java/com/pontofacil/pernambucanas/SyncWatchdogReceiver.kt') || '';
  assert.ok(watchdog.includes('class SyncWatchdogReceiver'));
  assert.ok(watchdog.includes('checkNowAsync'));

  const prefs = files.get('PontoFacilAndroid/app/src/main/java/com/pontofacil/pernambucanas/CompanionPrefs.kt') || '';
  assert.ok(prefs.includes('shiftEndedToday'));
  assert.ok(prefs.includes('fun isShiftEnded'));
  assert.ok(prefs.includes('fun shouldKeepActiveForeground'));
  assert.ok(prefs.includes('com.android.browser.application_id'));

  const syncService = files.get('PontoFacilAndroid/app/src/main/java/com/pontofacil/pernambucanas/CompanionSyncService.kt') || '';
  assert.ok(syncService.includes('STOP_FOREGROUND_REMOVE'));
  assert.ok(syncService.includes('stopForegroundAndIdle'));

  const overlayService = files.get('PontoFacilAndroid/app/src/main/java/com/pontofacil/pernambucanas/OverlayStatusService.kt') || '';
  assert.ok(overlayService.includes('headerRow?.visibility = View.GONE'));
  assert.ok(overlayService.includes('punchWebBtn?.visibility = View.GONE'));
});

test('parseStoredCredentialsJson synchronously hydrates valid saved credentials and rejects incomplete/malformed payloads', () => {
  assert.deepEqual(parseStoredCredentialsJson('{"usuario":" 12345678900 ","senha":"secret123"}'), {
    usuario: '12345678900',
    senha: 'secret123',
  });
  assert.equal(parseStoredCredentialsJson(null), null);
  assert.equal(parseStoredCredentialsJson(''), null);
  assert.equal(parseStoredCredentialsJson('{"usuario":"123","senha":""}'), null);
  assert.equal(parseStoredCredentialsJson('{"usuario":"   ","senha":"abc"}'), null);
  assert.equal(parseStoredCredentialsJson('{invalid-json'), null);
});

