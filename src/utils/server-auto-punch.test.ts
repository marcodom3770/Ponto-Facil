import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createUserKeyHash,
  decryptCredentialField,
  deriveStorageKey,
  encryptCredentialField,
  extractHHMMFromMarcacoes,
  formatLocalDateParts,
  isAllowedNorberApiUrl,
} from './server-auto-punch';

test('encryptCredentialField and decryptCredentialField round-trip securely without plaintext leak', () => {
  const key = deriveStorageKey('unit-test-vapid-secret');
  const encrypted = encryptCredentialField('MinhaSenhaSecreta!123', key);
  assert.equal(encrypted.includes('MinhaSenhaSecreta'), false);
  assert.equal(decryptCredentialField(encrypted, key), 'MinhaSenhaSecreta!123');
});

test('isAllowedNorberApiUrl blocks non-HTTPS and untrusted external hosts', () => {
  assert.equal(isAllowedNorberApiUrl('https://pnb-prd-ponto.lgcloud.com.br/Ponto'), true);
  assert.equal(isAllowedNorberApiUrl('https://api.norber.com.br/v1'), true);
  assert.equal(isAllowedNorberApiUrl('http://pnb-prd-ponto.lgcloud.com.br'), false);
  assert.equal(isAllowedNorberApiUrl('https://127.0.0.1/admin'), false);
  assert.equal(isAllowedNorberApiUrl('https://evil.example.com'), false);
});

test('formatLocalDateParts resolves Sao Paulo local time regardless of host timezone', () => {
  // 2026-11-17T15:05:30.000Z === 12:05:30 in America/Sao_Paulo (UTC-3)
  const utcDate = new Date('2026-11-17T15:05:30.000Z');
  const parts = formatLocalDateParts(utcDate, 'America/Sao_Paulo', 180);
  assert.equal(parts.localTimeStr, '12:05:30');
  assert.equal(parts.localShortTime, '12:05');
  assert.equal(parts.localRawDate, '2026-11-17');
});

test('extractHHMMFromMarcacoes extracts sorted HH:mm values cleanly', () => {
  assert.deepEqual(
    extractHHMMFromMarcacoes(['2026-11-17T12:00:05', '2026-11-17T08:02:11']),
    ['08:02', '12:00']
  );
});

test('createUserKeyHash unifies formatted and numeric CPF keys', () => {
  assert.equal(createUserKeyHash('506.275.268-02'), createUserKeyHash('50627526802'));
});
