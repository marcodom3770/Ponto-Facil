import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateCompanionCode,
  mergeCompanionState,
  normalizeCompanionCode,
  sanitizeWebAppUrl,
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

test('mergeCompanionState increments eventSeq, preserves ack timestamps, and activates lunch overlay flag', () => {
  const first = mergeCompanionState(undefined, {
    code: 'PF-123456',
    webAppUrl: 'https://ponto.app',
    lunchActive: true,
    lunchStartEpoch: 1000,
    lunchTargetEpoch: 3601000,
    expectedLunchEndStr: '13:00:00',
    workedText: '04h 00m / 08h 48m',
    bankText: '+01h 10m',
    todayPunchesSummary: '08:00 · 12:00',
  });
  assert.equal(first.eventSeq, 1);
  assert.equal(shouldTriggerLunchOverlay(first), true);

  const acked = mergeCompanionState(first, {
    code: 'PF-123456',
    lastCompanionAckEpoch: 99999,
    lastCompanionDeviceLabel: 'Android Companion',
    lunchActive: false,
    lunchTargetEpoch: null,
  });
  assert.equal(acked.eventSeq, 2);
  assert.equal(acked.lastCompanionAckEpoch, 99999);
  assert.equal(acked.lastCompanionDeviceLabel, 'Android Companion');
  assert.equal(shouldTriggerLunchOverlay(acked), false);
});
