import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPortalLoginFormBody,
  createUserKeyHash,
  decodeHtmlEntities,
  decryptCredentialField,
  deriveStorageKey,
  detectPortalLoginFailure,
  encryptCredentialField,
  extractAspNetHiddenFields,
  extractHHMMFromMarcacoes,
  extractHtmlRedirectUrl,
  extractInputFieldValue,
  formatLocalDateParts,
  getPortalLoginCandidates,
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

test('extractAspNetHiddenFields parses arbitrary attribute ordering and decodes entities', () => {
  const html = `
    <input type="hidden" value="vs+abc&#43;123&amp;4" name="__VIEWSTATE" id="__VIEWSTATE" />
    <input name="__VIEWSTATEGENERATOR" type="hidden" value="CA0B0334" />
    <input value="" type="hidden" name="__VIEWSTATEENCRYPTED" />
    <input id="__EVENTVALIDATION" name='__EVENTVALIDATION' value="ev/99+==" />
  `;
  const fields = extractAspNetHiddenFields(html);
  assert.equal(fields.viewState, 'vs+abc+123&4');
  assert.equal(fields.viewStateGenerator, 'CA0B0334');
  assert.equal(fields.viewStateEncrypted, '');
  assert.equal(fields.eventValidation, 'ev/99+==');
  assert.equal(extractInputFieldValue(html, 'missing'), '');
});

test('buildPortalLoginFormBody populates BOTH txtLoginT/txtLoginV and txtSenhaT/txtSenhaV', () => {
  const params = buildPortalLoginFormBody(
    {
      viewState: 'VS_VAL',
      viewStateGenerator: 'GEN_VAL',
      viewStateEncrypted: '',
      eventValidation: 'EV_VAL',
    },
    '50627526802',
    'Senha@2026'
  );
  assert.equal(params.get('ctl00$ContentPlaceHolder$txtLoginT'), '50627526802');
  assert.equal(params.get('ctl00$ContentPlaceHolder$txtLoginV'), '50627526802');
  assert.equal(params.get('ctl00$ContentPlaceHolder$txtSenhaT'), 'Senha@2026');
  assert.equal(params.get('ctl00$ContentPlaceHolder$txtSenhaV'), 'Senha@2026');
  assert.equal(params.get('__EVENTTARGET'), 'ctl00$ContentPlaceHolder$btnEntrar');
  assert.equal(params.get('__VIEWSTATE'), 'VS_VAL');
});

test('getPortalLoginCandidates preserves raw login and appends 11-digit CPF fallback when formatted', () => {
  assert.deepEqual(getPortalLoginCandidates('506.275.268-02'), ['506.275.268-02', '50627526802']);
  assert.deepEqual(getPortalLoginCandidates('50627526802'), ['50627526802']);
});

test('decodeHtmlEntities and extractHtmlRedirectUrl handle Portuguese accents and JS redirects', () => {
  assert.equal(
    decodeHtmlEntities('Login e/ou senha inv&aacute;lidos. Informe-os novamente.'),
    'Login e/ou senha inválidos. Informe-os novamente.'
  );
  assert.equal(
    extractHtmlRedirectUrl(
      '<script>window.location.href="/portal/inicio.aspx?ok=1&amp;v=2";</script>',
      'https://pernambucanas.lgcloud.com.br/autenticacao/principal2.aspx'
    ),
    'https://pernambucanas.lgcloud.com.br/portal/inicio.aspx?ok=1&v=2'
  );
});

test('detectPortalLoginFailure catches invalid credentials, 200 OK stuck login form, and allows 302 redirects', () => {
  const errRes = detectPortalLoginFailure({
    html: '<span class="msgAlerta">Login e/ou senha inv&aacute;lidos. Informe-os novamente.</span>',
    status: 200,
    locationHeader: '',
    baseUrl: 'https://pernambucanas.lgcloud.com.br/principal2.aspx',
  });
  assert.equal(errRes.failed, true);
  assert.equal(errRes.message, 'Login e/ou senha inválidos. Informe-os novamente.');

  const stuckRes = detectPortalLoginFailure({
    html: '<form><input id="ContentPlaceHolder_txtLoginT" /></form>',
    status: 200,
    locationHeader: '',
    baseUrl: 'https://pernambucanas.lgcloud.com.br/principal2.aspx',
  });
  assert.equal(stuckRes.failed, true);

  const okRedirect = detectPortalLoginFailure({
    html: '',
    status: 302,
    locationHeader: '/SAAA/Home.aspx',
    baseUrl: 'https://pernambucanas.lgcloud.com.br/principal2.aspx',
  });
  assert.equal(okRedirect.failed, false);
});

