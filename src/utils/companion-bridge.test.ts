import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateCompanionCode,
  isCompanionHandlingNotifications,
  mergeCompanionState,
  normalizeCompanionCode,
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
  assert.ok(files.size >= 15);
  assert.ok(allText.includes('PF-777888'));
  assert.ok(allText.includes('CompanionBackdropView'));
  assert.ok(allText.includes('ACTION_DISMISS_LUNCH'));
  assert.ok(allText.includes('/api/companion/preferences'));
  assert.ok(allText.includes('#e879f9'));
  assert.ok(allText.includes('color_rain'));
  assert.equal(allText.includes('android.webkit.WebView'), false);
  assert.equal(allText.includes('@drawable/widget_bg'), false);
});


