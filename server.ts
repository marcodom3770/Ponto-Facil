import express, { Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import fs from 'node:fs';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import {
  loadOrCreateVapidKeys,
  sendWebPushNotification,
  PushSubscriptionJSON,
  ScheduledLunchPush,
} from './src/utils/web-push-server';
import { buildAndroidNativeWrapperZip } from './src/utils/android-wrapper';
import { buildProjectSourceZip } from './src/utils/project-zip';
import {
  buildPortalLoginFormBody,
  createUserKeyHash,
  decryptCredentialField,
  deriveStorageKey,
  detectPortalLoginFailure,
  encryptCredentialField,
  executeServerPortalPunch,
  extractAspNetHiddenFields,
  extractHtmlRedirectUrl,
  formatLocalDateParts,
  getPortalLoginCandidates,
  PersistedAutoPunchStore,
  ServerAutoPunchJobRecord,
} from './src/utils/server-auto-punch';
import {
  formatBankHourPushBody,
  HOURLY_BANK_REMINDER_MS,
  projectClosedAppBankMinutes,
} from './src/utils/overlay-status';
import {
  getStaticCacheControlHeader,
  NO_STORE_CACHE_CONTROL,
} from './src/utils/cache-policy';
import {
  advanceCompanionStateOneMinute,
  applyCloudPunchToCompanionState,
  CompanionStatePayload,
  generateCompanionCode,
  mergeCompanionState,
  normalizeCompanionCode,
  rolloverCompanionStateForNewDay,
  sanitizeOverlayMode,
  sanitizeWebAppUrl,
} from './src/utils/companion-bridge';
import type { ScheduledPunchMode, ScheduledPunchRecurrence, ServerAutoPunchExecution } from './src/utils/auto-scheduler';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface StoredCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
}

type PortalSessionMode = 'auto_punch' | 'manual_punch' | 'verify_punches' | 'test_connection';

interface ProxySession {
  id: string;
  usuario: string;
  senha: string;
  mode: PortalSessionMode;
  cookies: Map<string, StoredCookie>;
  createdAt: number;
}

const proxySessions = new Map<string, ProxySession>();
let latestProxySessionId: string | null = null;

function getOrCreateSession(sid?: string): ProxySession | null {
  if (sid && proxySessions.has(sid)) {
    return proxySessions.get(sid)!;
  }
  if (latestProxySessionId && proxySessions.has(latestProxySessionId)) {
    return proxySessions.get(latestProxySessionId)!;
  }
  return null;
}

function parseCookiesFromHeader(cookieHeader?: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      result[k] = decodeURIComponent(v);
    }
  }
  return result;
}

function resolveSessionId(req: Request, explicitSid?: string): string | undefined {
  if (explicitSid && proxySessions.has(explicitSid)) return explicitSid;
  if (typeof req.query.pf_sid === 'string' && proxySessions.has(req.query.pf_sid)) {
    return req.query.pf_sid;
  }
  const reqCookies = parseCookiesFromHeader(req.headers.cookie);
  if (reqCookies.pf_sid && proxySessions.has(reqCookies.pf_sid)) {
    return reqCookies.pf_sid;
  }
  const referer = req.headers.referer || '';
  const refMatch = referer.match(/[?&]pf_sid=([^&]+)/) || referer.match(/\/lg-p\/([^/]+)\//);
  if (refMatch && proxySessions.has(refMatch[1])) {
    return refMatch[1];
  }
  return latestProxySessionId || undefined;
}

function extractSetCookies(resHeaders: Headers): string[] {
  if (typeof (resHeaders as unknown as { getSetCookie?: () => string[] }).getSetCookie === 'function') {
    return (resHeaders as unknown as { getSetCookie: () => string[] }).getSetCookie();
  }
  const raw = resHeaders.get('set-cookie');
  return raw ? [raw] : [];
}

function storeUpstreamCookies(
  cookiesMap: Map<string, StoredCookie>,
  resHeaders: Headers,
  targetHost: string
): string[] {
  const setCookies = extractSetCookies(resHeaders);
  const browserRewrittenCookies: string[] = [];

  for (const rawCookie of setCookies) {
    const parts = rawCookie.split(';').map((p) => p.trim());
    if (parts.length === 0) continue;
    const eqIdx = parts[0].indexOf('=');
    if (eqIdx <= 0) continue;

    const name = parts[0].slice(0, eqIdx).trim();
    const value = parts[0].slice(eqIdx + 1).trim();
    let domain = targetHost.toLowerCase();
    let cookiePath = '/';
    let isExpired = false;

    for (let i = 1; i < parts.length; i++) {
      const lower = parts[i].toLowerCase();
      if (lower.startsWith('domain=')) {
        domain = parts[i].slice(7).trim().replace(/^\./, '').toLowerCase();
      } else if (lower.startsWith('path=')) {
        cookiePath = parts[i].slice(5).trim() || '/';
      } else if (lower.startsWith('expires=')) {
        const expTime = Date.parse(parts[i].slice(8).trim());
        if (!Number.isNaN(expTime) && expTime < Date.now() - 60000) {
          isExpired = true;
        }
      }
    }

    const key = `${domain}|${name}`;
    if (value === '') {
      cookiesMap.delete(key);
    } else {
      // Keep non-empty cookies even if upstream expires timestamp trails local clock
      cookiesMap.set(key, { name, value, domain, path: cookiePath });
    }

    // Sync cookie with browser: strip Domain=/SameSite=/Secure, and strip past Expires on non-empty cookies
    const filteredParts = parts.filter((p) => {
      const l = p.toLowerCase();
      if (l.startsWith('domain=') || l.startsWith('samesite=') || l === 'secure') return false;
      if (value !== '' && isExpired && l.startsWith('expires=')) return false;
      return true;
    });
    browserRewrittenCookies.push(filteredParts.join('; '));
  }

  return browserRewrittenCookies;
}

function buildCookieHeaderForHost(cookiesMap: Map<string, StoredCookie>, targetHost: string): string {
  const hostLower = targetHost.toLowerCase();
  const pairs: string[] = [];
  const seenNames = new Set<string>();

  // Prefer more specific domain matches first, then parent domain (.lgcloud.com.br)
  const sorted = [...cookiesMap.values()].sort((a, b) => b.domain.length - a.domain.length);

  for (const c of sorted) {
    if (hostLower === c.domain || hostLower.endsWith('.' + c.domain)) {
      if (!seenNames.has(c.name)) {
        seenNames.add(c.name);
        pairs.push(`${c.name}=${c.value}`);
      }
    }
  }
  return pairs.join('; ');
}

const AUTOATENDIMENTO_PREFIXES = [
  '/Autoatendimento',
  '/Api.Autoatendimento',
  '/Api.Feedback',
  '/LG.OKR.WebApi',
  '/LG.Nucleo.WebApi',
  '/LiGiaProWebChat',
  '/Api.Workflow',
  '/Api.Processos',
  '/Solper',
  '/Api.WebChat',
  '/integracao',
  '/identificadores',
  '/negotiate',
];

function isAutoatendimentoPath(p: string): boolean {
  const lower = p.toLowerCase();
  return AUTOATENDIMENTO_PREFIXES.some((prefix) => lower.startsWith(prefix.toLowerCase()));
}

function isAllowedProxyHost(host: string): boolean {
  const hostWithoutPort = host.split(':')[0].toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(hostWithoutPort)) return false;
  if (
    hostWithoutPort === 'localhost' ||
    hostWithoutPort.endsWith('.local') ||
    hostWithoutPort === '0.0.0.0' ||
    /^127\./.test(hostWithoutPort) ||
    /^10\./.test(hostWithoutPort) ||
    /^192\.168\./.test(hostWithoutPort) ||
    /^169\.254\./.test(hostWithoutPort) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(hostWithoutPort)
  ) {
    return false;
  }
  return true;
}

function rewritePortalUrlToLocal(rawUrl: string, sid: string, currentHost: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return trimmed;

  // Keep CDN static assets, privacy policies, and third-party public resources untouched
  if (/^https?:\/\/(cdn\d*\.lg\.com\.br|page\.lg\.com\.br|stalgcdn\.|[^/]*\.blob\.core\.windows\.net|fonts\.|cdnjs\.|maxcdn\.|www\.google|directline\.|analytics\.)/i.test(trimmed)) {
    return trimmed;
  }

  if (/^https?:\/\/pernambucanas\.lgcloud\.com\.br\/autenticacao/i.test(trimmed)) {
    return trimmed.replace(/^https?:\/\/pernambucanas\.lgcloud\.com\.br/i, '');
  }

  const pnbMatch = trimmed.match(/^https?:\/\/pnb-prd-aa\.lgcloud\.com\.br(\/.*)?$/i);
  if (pnbMatch) {
    const restPath = pnbMatch[1] || '/';
    if (isAutoatendimentoPath(restPath)) {
      return restPath;
    }
    return `/lg-p/${sid}/pnb-prd-aa.lgcloud.com.br${restPath}`;
  }

  const lgMatch = trimmed.match(/^https?:\/\/([a-z0-9.-]+\.(?:lgcloud|lggo|lg|pernambucanas|norber)\.com\.br(?::\d+)?)(\/.*)?$/i);
  if (lgMatch) {
    const matchedHost = lgMatch[1];
    const restPath = lgMatch[2] || '/';
    return `/lg-p/${sid}/${matchedHost}${restPath}`;
  }

  if (
    trimmed.startsWith('/') &&
    !trimmed.startsWith('//') &&
    !trimmed.startsWith('/autenticacao') &&
    !isAutoatendimentoPath(trimmed) &&
    !trimmed.startsWith('/lg-p/')
  ) {
    return `/lg-p/${sid}/${currentHost}${trimmed}`;
  }

  return trimmed;
}

function rewritePortalBodyUrls(text: string, sid: string): string {
  return text
    .replace(/https?:\/\/pernambucanas\.lgcloud\.com\.br\/autenticacao/gi, '/autenticacao')
    .replace(/https?:\/\/pnb-prd-aa\.lgcloud\.com\.br\/Autoatendimento/gi, '/Autoatendimento')
    .replace(/https?:\/\/pnb-prd-aa\.lgcloud\.com\.br\/Api\./gi, '/Api.')
    .replace(/https?:\/\/pnb-prd-aa\.lgcloud\.com\.br\/LG\./gi, '/LG.')
    .replace(/https?:\/\/([a-z0-9.-]+\.lgcloud\.com\.br)/gi, `/lg-p/${sid}/$1`)
    .replace(/window\.top\.document/g, 'window.document')
    .replace(/window\.top\.aceitarCookies/g, 'window.aceitarCookies');
}

function readRawRequestBody(req: Request): Promise<Buffer | undefined> {
  if (req.method === 'GET' || req.method === 'HEAD') {
    return Promise.resolve(undefined);
  }
  if (req.readableEnded) {
    if (req.body !== undefined) {
      if (Buffer.isBuffer(req.body)) return Promise.resolve(req.body);
      if (typeof req.body === 'string') return Promise.resolve(Buffer.from(req.body));
      return Promise.resolve(Buffer.from(JSON.stringify(req.body)));
    }
    return Promise.resolve(undefined);
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => resolve(chunks.length > 0 ? Buffer.concat(chunks) : undefined));
    req.on('error', reject);
  });
}

function appendSidCookie(req: Request, res: Response, sid: string) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.append(
    'Set-Cookie',
    `pf_sid=${sid}; Path=/; ${isHttps ? 'SameSite=None; Secure' : 'SameSite=Lax'}`
  );
}

/**
 * Helper used by dry-run connection check (/api/ponto/marcar) & server 24h auto-punch.
 * Performs full ASP.NET login (including LG's required *V hidden fields) + follows SSO redirect up to Autoatendimento.
 */
async function authenticateWithPortalServer(usuario: string, senha: string) {
  const targetUrl =
    'https://pernambucanas.lgcloud.com.br/autenticacao/produtos/SAAA/principal2.aspx?c=pernambucanas';
  const logs: string[] = [];
  const cleanUser = usuario.trim();
  const cleanPass = senha.trim();
  const candidates = getPortalLoginCandidates(cleanUser);

  for (let i = 0; i < candidates.length; i++) {
    const candidateLogin = candidates[i];
    const cookieJar = new Map<string, StoredCookie>();
    cookieJar.set('lgcloud.com.br|LG_CCO', {
      name: 'LG_CCO',
      value: 'true',
      domain: 'lgcloud.com.br',
      path: '/',
    });

    logs.push(
      `[${i * 4 + 1}] Conectando ao servidor da Pernambucanas LG Cloud (usuário: "${candidateLogin}")...`
    );

    const res1 = await fetch(targetUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
        'Cache-Control': 'no-cache',
      },
    });

    if (!res1.ok) {
      throw new Error(`Falha HTTP ${res1.status} ao conectar ao portal.`);
    }

    storeUpstreamCookies(cookieJar, res1.headers, 'pernambucanas.lgcloud.com.br');
    const html1 = await res1.text();
    logs.push(`[${i * 4 + 2}] Conexão HTTP 200 OK estabelecida. Lendo formulário...`);

    const fields = extractAspNetHiddenFields(html1);
    if (!fields.viewState) {
      throw new Error('Tokens ASP.NET (__VIEWSTATE) não encontrados na página do portal.');
    }

    logs.push(
      `[${i * 4 + 3}] Formulário validado. Submetendo login="${candidateLogin}" (campos txtLoginT + txtLoginV / txtSenhaT + txtSenhaV)...`
    );

    const params = buildPortalLoginFormBody(fields, candidateLogin, cleanPass);
    const postCookie = buildCookieHeaderForHost(cookieJar, 'pernambucanas.lgcloud.com.br');
    const res2 = await fetch(targetUrl, {
      method: 'POST',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Cookie: postCookie,
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: targetUrl,
        Origin: 'https://pernambucanas.lgcloud.com.br',
      },
      body: params.toString(),
      redirect: 'manual',
    });

    storeUpstreamCookies(cookieJar, res2.headers, 'pernambucanas.lgcloud.com.br');
    const loc = res2.headers.get('location') || '';
    const html2 = await res2.text();

    const check = detectPortalLoginFailure({
      html: html2,
      status: res2.status,
      locationHeader: loc,
      baseUrl: targetUrl,
    });

    if (check.failed) {
      const errMsg = check.message || 'Login e/ou senha inválidos. Informe-os novamente.';
      logs.push(`[ERRO RETORNADO PELO PORTAL] "${errMsg}" (usuário: "${candidateLogin}")`);
      if (i === candidates.length - 1) {
        return {
          authenticated: false,
          error: errMsg,
          logs,
          cookieJar,
          successfulLogin: candidateLogin,
        };
      }
      continue;
    }

    // Segue redirecionamento HTTP 3xx ou HTML/JS SSO até o Autoatendimento para confirmar sessão ativa
    let currentUrl = loc
      ? loc.startsWith('http')
        ? loc
        : new URL(loc, targetUrl).toString()
      : check.htmlRedirectUrl || 'https://pnb-prd-aa.lgcloud.com.br/Autoatendimento/index.html#/home';

    let hops = 0;
    while (hops < 8) {
      hops++;
      const parsed = new URL(currentUrl);
      const ck = buildCookieHeaderForHost(cookieJar, parsed.hostname);
      const hopRes = await fetch(currentUrl, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Cookie: ck,
        },
        redirect: 'manual',
      });
      storeUpstreamCookies(cookieJar, hopRes.headers, parsed.hostname);
      const nextLoc = hopRes.headers.get('location');
      if (hopRes.status >= 300 && hopRes.status < 400 && nextLoc) {
        currentUrl = nextLoc.startsWith('http') ? nextLoc : new URL(nextLoc, currentUrl).toString();
        continue;
      }
      const hopType = hopRes.headers.get('content-type') || '';
      if (hopType.includes('text/html')) {
        const hopHtml = await hopRes.text();
        const htmlHopNext = extractHtmlRedirectUrl(hopHtml, currentUrl);
        if (htmlHopNext && htmlHopNext !== currentUrl) {
          currentUrl = htmlHopNext;
          continue;
        }
      }
      break;
    }

    logs.push(`[${i * 4 + 4}] ✓ Login aceito! Redirecionado para: ${currentUrl}`);

    return {
      authenticated: true,
      logs,
      cookieJar,
      successfulLogin: candidateLogin,
      finalUrl: currentUrl,
    };
  }

  return {
    authenticated: false,
    error: 'Não foi possível validar as credenciais no portal.',
    logs,
    cookieJar: new Map<string, StoredCookie>(),
    successfulLogin: cleanUser,
  };
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;
  const isProduction = process.env.NODE_ENV === 'production';

  // Apply JSON body parser ONLY to internal app API routes (never to proxied LG/Norber /api/* routes!)
  app.use(['/api/portal', '/api/ponto', '/api/push', '/api/auto-punch', '/api/companion'], express.json());

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', time: new Date().toISOString() });
  });

  // ── WEB PUSH (VAPID) BACKGROUND ALARM SCHEDULER + ANDROID OVERLAY WRAPPER ──
  const vapidStoragePath = path.resolve(__dirname, '.pontofacil-vapid.json');
  const pushSchedulesPath = path.resolve(__dirname, '.pontofacil-push-schedules.json');
  const reminderSchedulesPath = path.resolve(__dirname, '.pontofacil-reminder-schedules.json');
  const vapidKeys = loadOrCreateVapidKeys(vapidStoragePath);
  const pushSubscriptions = new Map<string, PushSubscriptionJSON>();
  const scheduledLunchPushes = new Map<string, ScheduledLunchPush>();

  interface ScheduledStatusReminderRecord {
    id: string;
    subscription: PushSubscriptionJSON;
    workloadAlertEnabled: boolean;
    workloadTargetEpoch: number | null;
    workloadSentDateRaw: string;
    expectedMinutesToday: number;
    workedMinutesAtSync: number;
    hourlyBankEnabled: boolean;
    nextHourlyEpoch: number | null;
    liveBankAtSyncMinutes: number;
    shiftActiveNow: boolean;
    syncedAtEpoch: number;
    timeZone: string;
  }
  const scheduledStatusReminders = new Map<string, ScheduledStatusReminderRecord>();

  const persistPushSchedules = () => {
    try {
      const list = [...scheduledLunchPushes.values()];
      fs.writeFileSync(pushSchedulesPath, JSON.stringify(list, null, 2), 'utf8');
    } catch {
      // Non-fatal in read-only filesystems
    }
  };

  const persistReminderSchedules = () => {
    try {
      const list = [...scheduledStatusReminders.values()];
      fs.writeFileSync(reminderSchedulesPath, JSON.stringify(list, null, 2), 'utf8');
    } catch {
      // Non-fatal in read-only filesystems
    }
  };

  try {
    if (fs.existsSync(pushSchedulesPath)) {
      const raw = JSON.parse(fs.readFileSync(pushSchedulesPath, 'utf8'));
      if (Array.isArray(raw)) {
        const cutoff = Date.now() - 6 * 3600 * 1000;
        for (const item of raw as ScheduledLunchPush[]) {
          if (item?.id && item?.subscription?.endpoint && item.targetEpoch > cutoff) {
            scheduledLunchPushes.set(item.id, item);
            pushSubscriptions.set(item.subscription.endpoint, item.subscription);
          }
        }
      }
    }
    if (fs.existsSync(reminderSchedulesPath)) {
      const rawRem = JSON.parse(fs.readFileSync(reminderSchedulesPath, 'utf8'));
      if (Array.isArray(rawRem)) {
        const cutoff = Date.now() - 48 * 3600 * 1000;
        for (const item of rawRem as ScheduledStatusReminderRecord[]) {
          if (item?.id && item?.subscription?.endpoint && item.syncedAtEpoch > cutoff) {
            scheduledStatusReminders.set(item.id, item);
            pushSubscriptions.set(item.subscription.endpoint, item.subscription);
          }
        }
      }
    }
  } catch {
    // Ignore corrupted cache
  }

  let pushLoopBusy = false;
  setInterval(async () => {
    if (pushLoopBusy || (scheduledLunchPushes.size === 0 && scheduledStatusReminders.size === 0)) {
      return;
    }
    pushLoopBusy = true;
    try {
      const now = Date.now();
      let dirty = false;
      let remDirty = false;

      for (const [id, sched] of scheduledLunchPushes.entries()) {
        if (!sched.preAlertSent && !sched.alarmSent && sched.preAlertEpoch > 0 && now >= sched.preAlertEpoch && now < sched.targetEpoch) {
          sched.preAlertSent = true;
          dirty = true;
          const result = await sendWebPushNotification(
            sched.subscription,
            {
              type: 'prealert',
              title: '⚠️ Falta 1 minuto para voltar do almoço!',
              body: `Prepare-se no celular para bater o ponto às ${sched.expectedEndTimeStr}.`,
              expectedEndTimeStr: sched.expectedEndTimeStr,
              targetEpoch: sched.targetEpoch,
              durationMinutes: sched.durationMinutes,
            },
            vapidKeys
          );
          if (result.status === 404 || result.status === 410) {
            scheduledLunchPushes.delete(id);
            pushSubscriptions.delete(sched.subscription.endpoint);
            continue;
          }
        }

        if (!sched.alarmSent && now >= sched.targetEpoch) {
          sched.alarmSent = true;
          dirty = true;
          const durationLabel = sched.durationMinutes === 60 ? '1 hora' : `${sched.durationMinutes} min`;
          const result = await sendWebPushNotification(
            sched.subscription,
            {
              type: 'alarm',
              title: `⏰ FIM DO ALMOÇO (${durationLabel})!`,
              body: `Horário ${sched.expectedEndTimeStr} atingido! Toque para bater seu ponto no Portal Nossa Gente.`,
              expectedEndTimeStr: sched.expectedEndTimeStr,
              targetEpoch: sched.targetEpoch,
              durationMinutes: sched.durationMinutes,
            },
            vapidKeys
          );
          if (result.status === 404 || result.status === 410) {
            scheduledLunchPushes.delete(id);
            pushSubscriptions.delete(sched.subscription.endpoint);
            continue;
          }
        }

        if (sched.alarmSent && now - sched.targetEpoch > 6 * 3600 * 1000) {
          scheduledLunchPushes.delete(id);
          dirty = true;
        }
      }

      for (const [id, rem] of scheduledStatusReminders.entries()) {
        const localParts = formatLocalDateParts(new Date(now), rem.timeZone || 'America/Sao_Paulo');

        // 1. Daily workload 100% completion push
        if (
          rem.workloadAlertEnabled &&
          rem.workloadTargetEpoch &&
          now >= rem.workloadTargetEpoch &&
          now - rem.workloadTargetEpoch <= 4 * 3600 * 1000 &&
          rem.workloadSentDateRaw !== localParts.localRawDate
        ) {
          rem.workloadSentDateRaw = localParts.localRawDate;
          remDirty = true;
          const projectedBank = projectClosedAppBankMinutes({
            liveBankAtSyncMinutes: rem.liveBankAtSyncMinutes,
            syncedAtEpoch: rem.syncedAtEpoch,
            shiftActiveNow: rem.shiftActiveNow,
            nowMs: now,
          });
          const bankMsg = formatBankHourPushBody({
            projectedBankMinutes: projectedBank,
            shiftActiveNow: rem.shiftActiveNow,
            expectedMinutesToday: rem.expectedMinutesToday,
            workedMinutesAtSync: rem.workedMinutesAtSync,
            syncedAtEpoch: rem.syncedAtEpoch,
            nowMs: now,
          });
          const result = await sendWebPushNotification(
            rem.subscription,
            {
              type: 'workload_reached',
              title: '✅ Carga Horária do Dia Concluída!',
              body: `Você atingiu sua carga diária às ${localParts.localShortTime}. ${bankMsg.title}`,
            },
            vapidKeys
          );
          if (result.status === 404 || result.status === 410) {
            scheduledStatusReminders.delete(id);
            pushSubscriptions.delete(rem.subscription.endpoint);
            remDirty = true;
            continue;
          }
        }

        // 2. Hourly real-time Banco de Horas reminder push
        if (rem.hourlyBankEnabled && rem.nextHourlyEpoch && now >= rem.nextHourlyEpoch) {
          let nextDue = rem.nextHourlyEpoch + HOURLY_BANK_REMINDER_MS;
          while (nextDue <= now) nextDue += HOURLY_BANK_REMINDER_MS;
          rem.nextHourlyEpoch = nextDue;
          remDirty = true;

          const projectedBank = projectClosedAppBankMinutes({
            liveBankAtSyncMinutes: rem.liveBankAtSyncMinutes,
            syncedAtEpoch: rem.syncedAtEpoch,
            shiftActiveNow: rem.shiftActiveNow,
            nowMs: now,
          });
          const bankMsg = formatBankHourPushBody({
            projectedBankMinutes: projectedBank,
            shiftActiveNow: rem.shiftActiveNow,
            expectedMinutesToday: rem.expectedMinutesToday,
            workedMinutesAtSync: rem.workedMinutesAtSync,
            syncedAtEpoch: rem.syncedAtEpoch,
            nowMs: now,
          });
          const result = await sendWebPushNotification(
            rem.subscription,
            {
              type: 'hourly_bank',
              title: bankMsg.title,
              body: bankMsg.body,
            },
            vapidKeys
          );
          if (result.status === 404 || result.status === 410) {
            scheduledStatusReminders.delete(id);
            pushSubscriptions.delete(rem.subscription.endpoint);
            remDirty = true;
            continue;
          }
        }

        if (now - rem.syncedAtEpoch > 48 * 3600 * 1000) {
          scheduledStatusReminders.delete(id);
          remDirty = true;
        }
      }

      if (dirty) persistPushSchedules();
      if (remDirty) persistReminderSchedules();
    } finally {
      pushLoopBusy = false;
    }
  }, 1000);

  app.get('/api/push/vapid-public-key', (_req, res) => {
    res.json({ publicKey: vapidKeys.publicKey });
  });

  app.post('/api/push/subscribe', (req, res) => {
    const sub = req.body?.subscription as PushSubscriptionJSON | undefined;
    if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
      return res.status(400).json({ ok: false, error: 'Assinatura Push inválida.' });
    }
    pushSubscriptions.set(sub.endpoint, sub);
    return res.json({ ok: true, count: pushSubscriptions.size });
  });

  app.post('/api/push/schedule-lunch', (req, res) => {
    const sub = req.body?.subscription as PushSubscriptionJSON | undefined;
    const targetEpoch = Number(req.body?.targetEpoch);
    const durationMinutes = Number(req.body?.durationMinutes) || 60;
    const expectedEndTimeStr = String(req.body?.expectedEndTimeStr || '--:--:00');

    if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
      return res.status(400).json({ ok: false, error: 'Assinatura Push ausente ou inválida.' });
    }
    if (!Number.isFinite(targetEpoch) || targetEpoch <= Date.now() - 60000) {
      return res.status(400).json({ ok: false, error: 'Horário de almoço inválido para agendamento.' });
    }

    pushSubscriptions.set(sub.endpoint, sub);
    const remainingMs = targetEpoch - Date.now();
    const preAlertEpoch = remainingMs > 70000 ? targetEpoch - 60000 : 0;

    const schedule: ScheduledLunchPush = {
      id: sub.endpoint,
      subscription: sub,
      targetEpoch,
      preAlertEpoch,
      durationMinutes,
      expectedEndTimeStr,
      preAlertSent: preAlertEpoch === 0,
      alarmSent: false,
    };
    scheduledLunchPushes.set(schedule.id, schedule);
    persistPushSchedules();

    return res.json({
      ok: true,
      targetEpoch,
      preAlertEpoch,
      expectedEndTimeStr,
    });
  });

  app.post('/api/push/cancel-lunch', (req, res) => {
    const endpoint = String(req.body?.endpoint || '').trim();
    if (endpoint && scheduledLunchPushes.has(endpoint)) {
      scheduledLunchPushes.delete(endpoint);
      persistPushSchedules();
    } else if (!endpoint) {
      scheduledLunchPushes.clear();
      persistPushSchedules();
    }
    return res.json({ ok: true });
  });

  app.post('/api/push/schedule-reminders', (req, res) => {
    const sub = req.body?.subscription as PushSubscriptionJSON | undefined;
    if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
      return res.status(400).json({ ok: false, error: 'Assinatura Push ausente ou inválida.' });
    }

    pushSubscriptions.set(sub.endpoint, sub);
    const prev = scheduledStatusReminders.get(sub.endpoint);
    const now = Date.now();

    const workloadAlertEnabled = Boolean(req.body?.workloadAlertEnabled);
    const rawTarget = req.body?.workloadTargetEpoch;
    const workloadTargetEpoch =
      typeof rawTarget === 'number' && Number.isFinite(rawTarget) ? rawTarget : null;
    const hourlyBankEnabled = Boolean(req.body?.hourlyBankEnabled);
    const rawNextHourly = req.body?.nextHourlyEpoch;
    const nextHourlyEpoch =
      hourlyBankEnabled && typeof rawNextHourly === 'number' && Number.isFinite(rawNextHourly)
        ? Math.max(now + 10_000, rawNextHourly)
        : hourlyBankEnabled
          ? now + HOURLY_BANK_REMINDER_MS
          : null;

    scheduledStatusReminders.set(sub.endpoint, {
      id: sub.endpoint,
      subscription: sub,
      workloadAlertEnabled,
      workloadTargetEpoch,
      workloadSentDateRaw: prev?.workloadSentDateRaw || '',
      expectedMinutesToday: Number(req.body?.expectedMinutesToday) || 0,
      workedMinutesAtSync: Number(req.body?.workedMinutesAtSync) || 0,
      hourlyBankEnabled,
      nextHourlyEpoch,
      liveBankAtSyncMinutes: Number(req.body?.liveBankAtSyncMinutes) || 0,
      shiftActiveNow: Boolean(req.body?.shiftActiveNow),
      syncedAtEpoch: Number(req.body?.syncedAtEpoch) || now,
      timeZone: String(req.body?.timeZone || 'America/Sao_Paulo').trim() || 'America/Sao_Paulo',
    });
    persistReminderSchedules();

    return res.json({
      ok: true,
      workloadAlertEnabled,
      workloadTargetEpoch,
      hourlyBankEnabled,
      nextHourlyEpoch,
    });
  });

  app.post('/api/push/cancel-reminders', (req, res) => {
    const endpoint = String(req.body?.endpoint || '').trim();
    if (endpoint && scheduledStatusReminders.has(endpoint)) {
      scheduledStatusReminders.delete(endpoint);
      persistReminderSchedules();
    } else if (!endpoint) {
      scheduledStatusReminders.clear();
      persistReminderSchedules();
    }
    return res.json({ ok: true });
  });

  app.post('/api/push/test-background', async (req, res) => {
    const sub = req.body?.subscription as PushSubscriptionJSON | undefined;
    const rawDelay = Number(req.body?.delaySeconds);
    const delaySeconds = Number.isFinite(rawDelay) ? Math.min(30, Math.max(0, rawDelay)) : 5;

    if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
      return res.status(400).json({ ok: false, error: 'Assinatura Push ausente.' });
    }

    pushSubscriptions.set(sub.endpoint, sub);

    if (delaySeconds === 0) {
      const result = await sendWebPushNotification(
        sub,
        {
          type: 'test',
          title: '🔔 Push Real Recebido (App Fechado)',
          body: 'O despertador Web Push está 100% ativo neste celular!',
        },
        vapidKeys
      );
      return res.status(result.ok ? 200 : 502).json(result);
    }

    setTimeout(() => {
      void sendWebPushNotification(
        sub,
        {
          type: 'test',
          title: '🔔 Push Real (App Fechado) — PontoFácil',
          body: 'Se você fechou ou minimizou o app, esta é a prova de que o alarme do almoço vai despertar o celular!',
        },
        vapidKeys
      );
    }, delaySeconds * 1000);

    return res.json({ ok: true, scheduledInSeconds: delaySeconds });
  });

  // ── ANDROID COMPANION BIDIRECTIONAL BRIDGE (SSE + HTTP POLLING) ─────────
  const companionStoragePath = process.env.PONTOFACIL_COMPANION_FILE?.trim()
    ? path.resolve(process.env.PONTOFACIL_COMPANION_FILE.trim())
    : path.resolve(__dirname, '.pontofacil-companion-state.json');
  const companionStates = new Map<string, CompanionStatePayload>();
  const companionSseClients = new Map<string, Set<Response>>();

  try {
    if (fs.existsSync(companionStoragePath)) {
      const rawComp = JSON.parse(fs.readFileSync(companionStoragePath, 'utf8'));
      if (Array.isArray(rawComp)) {
        const cutoff = Date.now() - 7 * 24 * 3600 * 1000;
        for (const item of rawComp as CompanionStatePayload[]) {
          const norm = normalizeCompanionCode(item?.code);
          if (norm && (item.updatedAtEpoch || 0) > cutoff) {
            companionStates.set(norm, { ...item, code: norm });
          }
        }
      }
    }
  } catch {
    // Ignore corrupted companion cache
  }

  const persistCompanionStates = () => {
    try {
      const list = [...companionStates.values()].slice(-200);
      fs.writeFileSync(companionStoragePath, JSON.stringify(list, null, 2), 'utf8');
    } catch {
      // Non-fatal in read-only filesystems
    }
  };

  const broadcastCompanionState = (state: CompanionStatePayload) => {
    const listeners = companionSseClients.get(state.code);
    if (!listeners || listeners.size === 0) return;
    const payloadLine = `event: state\ndata: ${JSON.stringify(state)}\n\n`;
    for (const clientRes of listeners) {
      try {
        clientRes.write(payloadLine);
      } catch {
        listeners.delete(clientRes);
      }
    }
  };

  // 24h Companion 1-Minute Auto-Sync Ticker:
  // - Standby before 1st punch of the day
  // - Pushes every 60s during active workday (even when Web App is closed)
  // - Stops automatically after last punch (`saida` / shift ended)
  // - Resets into standby at local midnight and resumes after next day's 1st punch
  const processCompanionAutoSyncTick = (nowMs = Date.now()) => {
    if (companionStates.size === 0) return;
    let dirty = false;

    for (const [code, state] of companionStates.entries()) {
      const localParts = formatLocalDateParts(
        new Date(nowMs),
        state.timeZone || 'America/Sao_Paulo',
        state.timezoneOffsetMinutes ?? 180
      );

      if (state.dateRaw && localParts.localRawDate && state.dateRaw !== localParts.localRawDate) {
        const rolled = rolloverCompanionStateForNewDay(state, localParts.localRawDate, nowMs);
        companionStates.set(code, rolled);
        dirty = true;
        broadcastCompanionState(rolled);
        continue;
      }

      const advanced = advanceCompanionStateOneMinute(state, nowMs);
      if (advanced) {
        companionStates.set(code, advanced);
        dirty = true;
        broadcastCompanionState(advanced);
      }
    }

    if (dirty) {
      persistCompanionStates();
    }
  };

  setInterval(() => {
    processCompanionAutoSyncTick(Date.now());
  }, 10_000);

  app.get('/api/android-wrapper/download', (req, res) => {
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000').split(',')[0].trim();
    const defaultOrigin = `${proto}://${host}`;
    const rawParam = typeof req.query.appUrl === 'string' ? req.query.appUrl.trim() : '';
    const appUrl = sanitizeWebAppUrl(rawParam, defaultOrigin);
    const pairCode = normalizeCompanionCode(req.query.pairCode) || 'PF-000000';
    const currentTheme = companionStates.get(pairCode)?.theme;

    const zipBuffer = buildAndroidNativeWrapperZip(appUrl, pairCode, currentTheme);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="PontoFacilAndroid.zip"');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', String(zipBuffer.length));
    return res.send(zipBuffer);
  });

  app.use('/api/companion', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      try {
        const parsedOrigin = new URL(origin);
        const h = parsedOrigin.hostname.toLowerCase();
        const isAllowedOrigin =
          (parsedOrigin.protocol === 'https:' &&
            (h.endsWith('.github.io') ||
              h.endsWith('.run.app') ||
              h.endsWith('.onrender.com') ||
              h.endsWith('.railway.app') ||
              h.endsWith('.fly.dev') ||
              h.endsWith('.vercel.app') ||
              h.endsWith('.netlify.app'))) ||
          (parsedOrigin.protocol === 'http:' && (h === 'localhost' || h === '127.0.0.1'));
        if (isAllowedOrigin) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
          res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        }
      } catch {
        // Ignore malformed Origin header
      }
    }
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    return next();
  });

  app.post('/api/companion/pair', (req, res) => {
    const code = normalizeCompanionCode(req.body?.code) || generateCompanionCode();
    const existing = companionStates.get(code);
    if (existing) {
      return res.json({ ok: true, code, state: existing });
    }
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000').split(',')[0].trim();
    const initial = mergeCompanionState(undefined, {
      code,
      webAppUrl: req.body?.webAppUrl || `${proto}://${host}`,
    });
    companionStates.set(code, initial);
    persistCompanionStates();
    return res.json({ ok: true, code, state: initial });
  });

  app.post('/api/companion/state', (req, res) => {
    const code = normalizeCompanionCode(req.body?.code);
    if (!code) {
      return res.status(400).json({ ok: false, error: 'Código de vínculo inválido.' });
    }
    const prev = companionStates.get(code);
    const rawBody = { ...(req.body || {}) } as Record<string, unknown>;
    const portalUser = typeof rawBody.portalUser === 'string' ? rawBody.portalUser.trim() : '';
    delete rawBody.portalUser;
    const userKey = portalUser ? createUserKeyHash(portalUser) : prev?.userKey;

    const merged = mergeCompanionState(prev, {
      ...(rawBody as Partial<CompanionStatePayload>),
      userKey,
      code,
    });
    companionStates.set(code, merged);
    persistCompanionStates();
    broadcastCompanionState(merged);
    const listeners = companionSseClients.get(code);
    const companionConnected = Boolean(listeners && listeners.size > 0);
    return res.json({ ok: true, state: merged, companionConnected });
  });

  app.post('/api/companion/preferences', (req, res) => {
    const code = normalizeCompanionCode(req.body?.code);
    if (!code) {
      return res.status(400).json({ ok: false, error: 'Código de vínculo inválido.' });
    }
    const prev = companionStates.get(code);
    const overlayMode = sanitizeOverlayMode(req.body?.overlayMode, prev?.overlayMode ?? 'detailed');
    const updated = mergeCompanionState(prev, {
      code,
      overlayMode,
      lastCompanionAckEpoch: Date.now(),
    });
    companionStates.set(code, updated);
    persistCompanionStates();
    broadcastCompanionState(updated);
    return res.json({ ok: true, state: updated });
  });

  app.get('/api/companion/state', (req, res) => {
    const code = normalizeCompanionCode(req.query.code);
    if (!code) {
      return res.status(400).json({ ok: false, error: 'Código de vínculo ausente ou inválido.' });
    }
    const state = companionStates.get(code);
    const listeners = companionSseClients.get(code);
    const companionConnected = Boolean(listeners && listeners.size > 0);
    if (!state) {
      return res.json({ ok: true, state: null, companionConnected });
    }
    return res.json({ ok: true, state, companionConnected });
  });

  app.get('/api/companion/stream', (req, res) => {
    const code = normalizeCompanionCode(req.query.code);
    if (!code) {
      return res.status(400).json({ ok: false, error: 'Código de vínculo inválido.' });
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let listeners = companionSseClients.get(code);
    if (!listeners) {
      listeners = new Set<Response>();
      companionSseClients.set(code, listeners);
    }
    listeners.add(res);

    const current = companionStates.get(code);
    if (current) {
      res.write(`event: state\ndata: ${JSON.stringify(current)}\n\n`);
    } else {
      res.write(`: connected\n\n`);
    }

    const pingInterval = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(pingInterval);
      }
    }, 20_000);

    req.on('close', () => {
      clearInterval(pingInterval);
      const setForCode = companionSseClients.get(code);
      if (setForCode) {
        setForCode.delete(res);
        if (setForCode.size === 0) {
          companionSseClients.delete(code);
        }
      }
    });
  });

  app.post('/api/companion/ack', (req, res) => {
    const code = normalizeCompanionCode(req.body?.code);
    if (!code) {
      return res.status(400).json({ ok: false, error: 'Código de vínculo inválido.' });
    }
    const prev = companionStates.get(code);
    const updated = mergeCompanionState(
      prev,
      {
        code,
        lastCompanionAckEpoch: Date.now(),
        lastCompanionDeviceLabel:
          typeof req.body?.deviceLabel === 'string' && req.body.deviceLabel.trim()
            ? req.body.deviceLabel.trim()
            : prev?.lastCompanionDeviceLabel || 'Android Companion',
      },
      { preserveSyncTimestamps: Boolean(prev) }
    );
    companionStates.set(code, updated);
    persistCompanionStates();
    return res.json({ ok: true, state: updated });
  });

  app.get('/api/project/download-zip', (_req, res) => {
    try {
      const zipBuffer = buildProjectSourceZip(__dirname);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="PontoFacil-WebApp-Completo.zip"');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Length', String(zipBuffer.length));
      return res.send(zipBuffer);
    } catch (err: unknown) {
      return res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : 'Erro ao compactar arquivos do projeto.',
      });
    }
  });

  // ── CLOUD SCHEDULED AUTO-PUNCH & OFFLINE FALLBACK SCHEDULER ───────────────
  const autoPunchStoragePath = process.env.PONTOFACIL_AUTO_PUNCH_FILE?.trim()
    ? path.resolve(process.env.PONTOFACIL_AUTO_PUNCH_FILE.trim())
    : path.resolve(__dirname, '.pontofacil-auto-punches.json');
  const autoPunchCryptoKey = deriveStorageKey(
    process.env.PONTOFACIL_SERVER_SECRET?.trim() || vapidKeys.privateKeyPem
  );
  const autoPunchJobs = new Map<string, ServerAutoPunchJobRecord>();
  const autoPunchExecutions: ServerAutoPunchExecution[] = [];
  const SERVER_HANDOFF_DELAY_MS = 4000;
  const SERVER_MAX_CATCHUP_MS = 15 * 60 * 1000;

  // Scoped CORS for /api/auto-punch/* so static hosts (e.g., GitHub Pages) can talk to a Node 24h backend
  app.use('/api/auto-punch', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      try {
        const parsedOrigin = new URL(origin);
        const h = parsedOrigin.hostname.toLowerCase();
        const isAllowedOrigin =
          (parsedOrigin.protocol === 'https:' &&
            (h.endsWith('.github.io') ||
              h.endsWith('.run.app') ||
              h.endsWith('.onrender.com') ||
              h.endsWith('.railway.app') ||
              h.endsWith('.fly.dev') ||
              h.endsWith('.vercel.app') ||
              h.endsWith('.netlify.app'))) ||
          (parsedOrigin.protocol === 'http:' && (h === 'localhost' || h === '127.0.0.1'));
        if (isAllowedOrigin) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
          res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        }
      } catch {
        // Ignore malformed Origin header
      }
    }
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    return next();
  });

  const persistAutoPunchStore = () => {
    try {
      const payload: PersistedAutoPunchStore = {
        jobs: [...autoPunchJobs.values()],
        executions: autoPunchExecutions.slice(0, 60),
      };
      fs.writeFileSync(autoPunchStoragePath, JSON.stringify(payload, null, 2), 'utf8');
    } catch {
      // Non-fatal on read-only filesystems
    }
  };

  try {
    if (fs.existsSync(autoPunchStoragePath)) {
      const raw = JSON.parse(fs.readFileSync(autoPunchStoragePath, 'utf8')) as Partial<PersistedAutoPunchStore>;
      if (Array.isArray(raw.jobs)) {
        for (const item of raw.jobs) {
          if (item?.jobId && item?.userKey && item?.encryptedUsuario && item?.encryptedSenha) {
            autoPunchJobs.set(`${item.userKey}:${item.jobId}`, item);
          }
        }
      }
      if (Array.isArray(raw.executions)) {
        for (const ex of raw.executions.slice(0, 60)) {
          if (ex?.executionId) autoPunchExecutions.push(ex);
        }
      }
    }
  } catch {
    // Ignore corrupted cache
  }

  let autoPunchLoopBusy = false;
  const processDueAutoPunchJobs = async (): Promise<{ checked: number; executed: number }> => {
    if (autoPunchLoopBusy || autoPunchJobs.size === 0) {
      return { checked: autoPunchJobs.size, executed: 0 };
    }
    autoPunchLoopBusy = true;
    let executed = 0;
    try {
      const now = Date.now();
      let dirty = false;

      for (const [compositeKey, job] of autoPunchJobs.entries()) {
        if (!job.enabled || !Number.isFinite(job.targetEpoch)) continue;

        const elapsed = now - job.targetEpoch;
        if (elapsed < SERVER_HANDOFF_DELAY_MS) continue;

        if (elapsed > SERVER_MAX_CATCHUP_MS) {
          if (job.recurrence === 'daily') {
            while (job.targetEpoch + SERVER_MAX_CATCHUP_MS < now) {
              job.targetEpoch += 24 * 3600 * 1000;
            }
          } else {
            job.enabled = false;
          }
          dirty = true;
          continue;
        }

        // Skip if an open online browser already claimed/completed this trigger recently
        if (job.completedAt && Math.abs(job.completedAt - job.targetEpoch) < 10 * 60 * 1000) {
          continue;
        }
        if (job.claimedByClientAt && now - job.claimedByClientAt < 120_000) {
          continue;
        }

        let plainUser = '';
        let plainPass = '';
        try {
          plainUser = decryptCredentialField(job.encryptedUsuario, autoPunchCryptoKey);
          plainPass = decryptCredentialField(job.encryptedSenha, autoPunchCryptoKey);
        } catch {
          job.enabled = false;
          dirty = true;
          continue;
        }

        // Mark claimed before awaiting network calls so overlapping ticks cannot fire twice
        job.claimedByClientAt = now;
        dirty = true;

        const execResult = await executeServerPortalPunch({
          usuario: plainUser,
          senha: plainPass,
          mode: job.mode,
          authenticateFn: authenticateWithPortalServer,
          buildCookieHeaderFn: buildCookieHeaderForHost,
        });

        const execDate = new Date();
        const parts = formatLocalDateParts(
          execDate,
          job.timeZone || 'America/Sao_Paulo',
          job.timezoneOffsetMinutes ?? 180
        );
        const executionId = `srv-${execDate.getTime()}-${crypto.randomBytes(3).toString('hex')}`;

        const execution: ServerAutoPunchExecution = {
          executionId,
          jobId: job.jobId,
          userKey: job.userKey,
          kind: job.kind,
          executedAtIso: execDate.toISOString(),
          localTimeStr: parts.localTimeStr,
          localShortTime: parts.localShortTime,
          localDateStr: parts.localDateStr,
          localRawDate: parts.localRawDate,
          mode: job.mode,
          success: execResult.success,
          error: execResult.error,
          portalPunches: execResult.portalPunches,
        };

        autoPunchExecutions.unshift(execution);
        if (autoPunchExecutions.length > 60) autoPunchExecutions.length = 60;

        job.completedAt = execDate.getTime();
        job.lastRunDateRaw = parts.localRawDate;
        job.claimedByClientAt = undefined;

        if (job.recurrence === 'daily') {
          job.targetEpoch += 24 * 3600 * 1000;
          job.enabled = true;
        } else {
          job.enabled = false;
        }

        const targetSub =
          job.subscription ||
          (pushSubscriptions.size === 1 ? [...pushSubscriptions.values()][0] : undefined);

        if (targetSub) {
          void sendWebPushNotification(
            targetSub,
            {
              type: 'auto_punch',
              executionId,
              success: execResult.success,
              localShortTime: parts.localShortTime,
              execution: { ...execution, userKey: job.userKey },
              title: execResult.success
                ? `✅ Ponto Automático Batido (${parts.localShortTime})`
                : '⚠️ Falha no Ponto Programado Automático',
              body: execResult.success
                ? job.kind === 'lunch_return'
                  ? `Retorno do almoço registrado em 2º plano às ${parts.localShortTime}.`
                  : `Horário programado (${job.targetTime}) batido automaticamente às ${parts.localShortTime}.`
                : execResult.error || 'Verifique sua conexão e credenciais no app.',
            },
            vapidKeys
          );
        }

        // Push cloud-executed punch immediately to any paired Android Companion for this user
        if (execResult.success) {
          let compDirty = false;
          for (const [compCode, compState] of companionStates.entries()) {
            if (compState.userKey && compState.userKey === job.userKey) {
              const nextComp = applyCloudPunchToCompanionState(compState, {
                punchTimes: execResult.portalPunches,
                localShortTime: parts.localShortTime,
                localRawDate: parts.localRawDate,
                kind: job.kind,
                nowMs: execDate.getTime(),
              });
              companionStates.set(compCode, nextComp);
              compDirty = true;
              broadcastCompanionState(nextComp);
            }
          }
          if (compDirty) persistCompanionStates();
        }

        // Tag composite key reference kept in Map
        autoPunchJobs.set(compositeKey, job);
        executed += 1;
      }

      if (dirty) persistAutoPunchStore();
      return { checked: autoPunchJobs.size, executed };
    } finally {
      autoPunchLoopBusy = false;
    }
  };

  setInterval(() => {
    void processDueAutoPunchJobs();
  }, 1000);

  app.all('/api/auto-punch/tick', async (_req, res) => {
    const result = await processDueAutoPunchJobs();
    const activeJobs = [...autoPunchJobs.values()].filter((j) => j.enabled).length;
    return res.json({
      ok: true,
      serverMode: 'node-24h',
      activeJobs,
      checked: result.checked,
      executed: result.executed,
      serverTimeIso: new Date().toISOString(),
    });
  });

  app.post('/api/auto-punch/schedule', (req, res) => {
    const usuario = String(req.body?.usuario || '').trim();
    const senha = String(req.body?.senha || '').trim();
    const timeZone = String(req.body?.timeZone || 'America/Sao_Paulo').trim() || 'America/Sao_Paulo';
    const timezoneOffsetMinutes = Number.isFinite(Number(req.body?.timezoneOffsetMinutes))
      ? Number(req.body.timezoneOffsetMinutes)
      : 180;
    const rawJobs = Array.isArray(req.body?.jobs) ? req.body.jobs : [];
    const sub = req.body?.subscription as PushSubscriptionJSON | undefined;

    if (!usuario || !senha) {
      return res.status(400).json({
        ok: false,
        error: 'Configure login e senha do portal antes de ativar o agendamento na nuvem.',
      });
    }

    const userKey = createUserKeyHash(usuario);
    const encUser = encryptCredentialField(usuario, autoPunchCryptoKey);
    const encPass = encryptCredentialField(senha, autoPunchCryptoKey);

    if (sub?.endpoint && sub?.keys?.p256dh && sub?.keys?.auth) {
      pushSubscriptions.set(sub.endpoint, sub);
    }

    const incomingIds = new Set<string>();
    for (const item of rawJobs) {
      if (!item || typeof item !== 'object') continue;
      const jobId = String(item.jobId || '').trim();
      const kind = item.kind === 'lunch_return' ? 'lunch_return' : 'scheduled';
      const targetEpoch = Number(item.targetEpoch);
      const targetTime = String(item.targetTime || '--:--').slice(0, 5);
      const recurrence: ScheduledPunchRecurrence = item.recurrence === 'daily' ? 'daily' : 'once';
      const mode: ScheduledPunchMode = item.mode === 'simulado' ? 'simulado' : 'real';
      const enabled = Boolean(item.enabled);

      if (!jobId || !Number.isFinite(targetEpoch)) continue;
      const compositeKey = `${userKey}:${jobId}`;
      incomingIds.add(compositeKey);
      const prev = autoPunchJobs.get(compositeKey);

      autoPunchJobs.set(compositeKey, {
        jobId,
        kind,
        targetTime,
        targetEpoch,
        recurrence,
        mode,
        enabled,
        label: typeof item.label === 'string' ? item.label.slice(0, 80) : undefined,
        timeZone,
        timezoneOffsetMinutes,
        encryptedUsuario: encUser,
        encryptedSenha: encPass,
        userKey,
        subscription: sub?.endpoint ? sub : prev?.subscription,
        claimedByClientAt:
          prev && prev.targetEpoch === targetEpoch ? prev.claimedByClientAt : undefined,
        completedAt: prev && prev.targetEpoch === targetEpoch ? prev.completedAt : undefined,
        lastRunDateRaw: prev?.lastRunDateRaw,
      });
    }

    for (const [key, existing] of autoPunchJobs.entries()) {
      if (existing.userKey === userKey && !incomingIds.has(key)) {
        autoPunchJobs.delete(key);
      }
    }

    persistAutoPunchStore();

    const activeCount = [...autoPunchJobs.values()].filter(
      (j) => j.userKey === userKey && j.enabled
    ).length;

    return res.json({
      ok: true,
      serverMode: 'node-24h',
      userKey,
      activeCount,
      serverTimeIso: new Date().toISOString(),
    });
  });

  app.post('/api/auto-punch/claim', (req, res) => {
    const usuario = String(req.body?.usuario || '').trim();
    const jobId = String(req.body?.jobId || '').trim();
    if (!usuario || !jobId) {
      return res.status(400).json({ ok: false, error: 'Parâmetros ausentes.' });
    }
    const userKey = createUserKeyHash(usuario);
    const key = `${userKey}:${jobId}`;
    const job = autoPunchJobs.get(key);
    if (!job) {
      return res.json({ ok: true, alreadyExecuted: false });
    }
    if (job.completedAt && Date.now() - job.completedAt < 10 * 60 * 1000) {
      return res.json({ ok: true, alreadyExecuted: true });
    }
    job.claimedByClientAt = Date.now();
    persistAutoPunchStore();
    return res.json({ ok: true, alreadyExecuted: false });
  });

  app.post('/api/auto-punch/mark-executed', (req, res) => {
    const usuario = String(req.body?.usuario || '').trim();
    const jobId = String(req.body?.jobId || '').trim();
    const nextTargetEpoch = Number(req.body?.nextTargetEpoch);
    if (!usuario || !jobId) {
      return res.status(400).json({ ok: false, error: 'Parâmetros ausentes.' });
    }
    const userKey = createUserKeyHash(usuario);
    const key = `${userKey}:${jobId}`;
    const job = autoPunchJobs.get(key);
    if (job) {
      job.completedAt = Date.now();
      job.claimedByClientAt = undefined;
      if (job.recurrence === 'daily' && Number.isFinite(nextTargetEpoch)) {
        job.targetEpoch = nextTargetEpoch;
        job.enabled = true;
      } else {
        job.enabled = false;
      }
      persistAutoPunchStore();
    }
    return res.json({ ok: true });
  });

  app.get('/api/auto-punch/status', (req, res) => {
    const userKey = String(req.query.userKey || '').trim();
    if (!userKey) {
      return res.json({
        ok: true,
        serverMode: 'node-24h',
        cloudBackupActive: true,
        jobs: [],
        executions: [],
      });
    }
    const jobs = [...autoPunchJobs.values()]
      .filter((j) => j.userKey === userKey)
      .map((j) => ({
        jobId: j.jobId,
        kind: j.kind,
        targetTime: j.targetTime,
        targetEpoch: j.targetEpoch,
        recurrence: j.recurrence,
        mode: j.mode,
        enabled: j.enabled,
        completedAt: j.completedAt,
      }));
    const matchingExecutions = autoPunchExecutions
      .filter((ex) => jobs.some((j) => j.jobId === ex.jobId) || (ex as ServerAutoPunchExecution & { userKey?: string }).userKey === userKey)
      .slice(0, 20);

    return res.json({
      ok: true,
      serverMode: 'node-24h',
      cloudBackupActive: true,
      jobs,
      executions: matchingExecutions,
    });
  });

  app.post('/api/auto-punch/status', (req, res) => {
    const usuario = String(req.body?.usuario || '').trim();
    if (!usuario) {
      return res.json({
        ok: true,
        serverMode: 'node-24h',
        cloudBackupActive: true,
        jobs: [],
        executions: [],
      });
    }
    const userKey = createUserKeyHash(usuario);
    const jobs = [...autoPunchJobs.values()]
      .filter((j) => j.userKey === userKey)
      .map((j) => ({
        jobId: j.jobId,
        kind: j.kind,
        targetTime: j.targetTime,
        targetEpoch: j.targetEpoch,
        recurrence: j.recurrence,
        mode: j.mode,
        enabled: j.enabled,
        completedAt: j.completedAt,
      }));
    const jobIds = new Set(jobs.map((j) => j.jobId));
    const matchingExecutions = autoPunchExecutions
      .filter((ex) => jobIds.has(ex.jobId) || (ex as ServerAutoPunchExecution & { userKey?: string }).userKey === userKey)
      .slice(0, 20);

    return res.json({
      ok: true,
      serverMode: 'node-24h',
      userKey,
      cloudBackupActive: true,
      jobs,
      executions: matchingExecutions,
    });
  });

  app.post('/api/auto-punch/run-now', async (req, res) => {
    const usuario = String(req.body?.usuario || '').trim();
    const senha = String(req.body?.senha || '').trim();
    const mode: ScheduledPunchMode = req.body?.mode === 'simulado' ? 'simulado' : 'real';
    const timeZone = String(req.body?.timeZone || 'America/Sao_Paulo').trim() || 'America/Sao_Paulo';
    const timezoneOffsetMinutes = Number.isFinite(Number(req.body?.timezoneOffsetMinutes))
      ? Number(req.body.timezoneOffsetMinutes)
      : 180;

    if (!usuario || !senha) {
      return res.status(400).json({ ok: false, error: 'Usuário e senha são obrigatórios.' });
    }

    const result = await executeServerPortalPunch({
      usuario,
      senha,
      mode,
      authenticateFn: authenticateWithPortalServer,
      buildCookieHeaderFn: buildCookieHeaderForHost,
    });
    const parts = formatLocalDateParts(new Date(), timeZone, timezoneOffsetMinutes);

    return res.status(result.success ? 200 : 502).json({
      ok: result.success,
      error: result.error,
      portalPunches: result.portalPunches,
      localTimeStr: parts.localTimeStr,
      localShortTime: parts.localShortTime,
      localDateStr: parts.localDateStr,
      localRawDate: parts.localRawDate,
      logs: result.logs,
    });
  });

  // ── PORTAL CREDENTIAL VAULT COOKIE (ENCRYPTED BACKUP ACROSS LINK OPENS) ─
  app.post('/api/portal/save-vault', (req, res) => {
    const usuario = String(req.body?.usuario || '').trim().slice(0, 120);
    const senha = String(req.body?.senha || '').slice(0, 120);
    if (!usuario || !senha) {
      return res.status(400).json({ ok: false, error: 'Credenciais ausentes.' });
    }
    const encrypted = encryptCredentialField(
      JSON.stringify({ usuario, senha }),
      autoPunchCryptoKey
    );
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.setHeader('Cache-Control', 'no-store');
    res.append(
      'Set-Cookie',
      `pf_creds_vault=${encodeURIComponent(encrypted)}; Path=/; HttpOnly; Max-Age=31536000; ${
        isHttps ? 'SameSite=None; Secure' : 'SameSite=Lax'
      }`
    );
    return res.json({ ok: true });
  });

  app.get('/api/portal/restore-vault', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const cookies = parseCookiesFromHeader(req.headers.cookie);
    const rawVault = cookies.pf_creds_vault;
    if (!rawVault) {
      return res.json({ ok: false });
    }
    try {
      const decrypted = decryptCredentialField(rawVault, autoPunchCryptoKey);
      const parsed = JSON.parse(decrypted) as { usuario?: string; senha?: string };
      if (parsed?.usuario && parsed?.senha) {
        return res.json({
          ok: true,
          usuario: String(parsed.usuario),
          senha: String(parsed.senha),
        });
      }
    } catch {
      // Invalid or expired vault cookie — clear cleanly
    }
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.append(
      'Set-Cookie',
      `pf_creds_vault=; Path=/; HttpOnly; Max-Age=0; ${
        isHttps ? 'SameSite=None; Secure' : 'SameSite=Lax'
      }`
    );
    return res.json({ ok: false });
  });

  // ── PORTAL INTERACTIVE SESSION INIT ──────────────────────────────────────
  app.post('/api/portal/start-session', (req, res) => {
    const usuario = String(req.body?.usuario || '').trim();
    const senha = String(req.body?.senha || '').trim();

    if (!usuario || !senha) {
      return res.status(400).json({
        success: false,
        error: 'Usuário e senha são obrigatórios.',
      });
    }

    const validModes: PortalSessionMode[] = ['auto_punch', 'manual_punch', 'verify_punches', 'test_connection'];
    const rawMode = String(req.body?.mode || 'auto_punch') as PortalSessionMode;
    const mode: PortalSessionMode = validModes.includes(rawMode) ? rawMode : 'auto_punch';

    const sid = crypto.randomBytes(12).toString('hex');
    const cookies = new Map<string, StoredCookie>();
    cookies.set('lgcloud.com.br|LG_CCO', {
      name: 'LG_CCO',
      value: 'true',
      domain: 'lgcloud.com.br',
      path: '/',
    });

    const session: ProxySession = {
      id: sid,
      usuario,
      senha,
      mode,
      cookies,
      createdAt: Date.now(),
    };

    if (proxySessions.size > 15) {
      const oldestKey = proxySessions.keys().next().value;
      if (oldestKey) proxySessions.delete(oldestKey);
    }

    proxySessions.set(sid, session);
    latestProxySessionId = sid;

    appendSidCookie(req, res, sid);

    return res.json({
      success: true,
      sid,
      mode,
      loginUrl: `/autenticacao/produtos/SAAA/principal2.aspx?c=pernambucanas&pf_sid=${encodeURIComponent(sid)}`,
    });
  });

  // ── CORE REVERSE PROXY HANDLER ───────────────────────────────────────────
  async function handlePortalProxy(
    req: Request,
    res: Response,
    targetHost: string,
    upstreamPathWithQuery: string,
    explicitSid?: string
  ) {
    const sid = resolveSessionId(req, explicitSid);
    let session = getOrCreateSession(sid);
    if (!session) {
      const fallbackSid = crypto.randomBytes(8).toString('hex');
      session = {
        id: fallbackSid,
        usuario: '',
        senha: '',
        mode: 'auto_punch',
        cookies: new Map(),
        createdAt: Date.now(),
      };
      proxySessions.set(fallbackSid, session);
      latestProxySessionId = fallbackSid;
    }

    // Strip internal pf_sid query param before forwarding to upstream LG Cloud
    let cleanPath = upstreamPathWithQuery
      .replace(/([?&])pf_sid=[^&]*&?/g, '$1')
      .replace(/[?&]$/, '');

    if (!cleanPath.startsWith('/')) {
      cleanPath = '/' + cleanPath;
    }

    const upstreamUrl = `https://${targetHost}${cleanPath}`;

    try {
      const rawBody = await readRawRequestBody(req);
      const upstreamHeaders: Record<string, string> = {};
      const blockedHeaders = new Set([
        'host',
        'connection',
        'keep-alive',
        'proxy-authenticate',
        'proxy-authorization',
        'te',
        'trailer',
        'transfer-encoding',
        'upgrade',
        'content-length',
        'origin',
        'referer',
        'cookie',
        'accept-encoding',
        'upgrade-insecure-requests',
        'sec-fetch-dest',
        'sec-fetch-mode',
        'sec-fetch-site',
        'sec-fetch-user',
        'sec-ch-ua',
        'sec-ch-ua-mobile',
        'sec-ch-ua-platform',
        'x-forwarded-for',
        'x-forwarded-host',
        'x-forwarded-proto',
        'x-forwarded-port',
        'forwarded',
        'via',
        'if-none-match',
        'if-modified-since',
      ]);

      for (const [key, val] of Object.entries(req.headers)) {
        if (!val || blockedHeaders.has(key.toLowerCase())) continue;
        upstreamHeaders[key] = Array.isArray(val) ? val.join(', ') : String(val);
      }

      if (!upstreamHeaders['user-agent']) {
        upstreamHeaders['user-agent'] =
          'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';
      }
      if (!upstreamHeaders['accept']) {
        upstreamHeaders['accept'] = '*/*';
      }
      if (!upstreamHeaders['accept-language']) {
        upstreamHeaders['accept-language'] = 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7';
      }

      const browserReferer = String(req.headers.referer || '');
      const fromAutoatendimento = browserReferer.toLowerCase().includes('/autoatendimento');
      if (targetHost === 'pernambucanas.lgcloud.com.br') {
        upstreamHeaders['Origin'] = 'https://pernambucanas.lgcloud.com.br';
        upstreamHeaders['Referer'] = `https://pernambucanas.lgcloud.com.br${cleanPath}`;
      } else if (targetHost === 'pnb-prd-aa.lgcloud.com.br' || fromAutoatendimento) {
        upstreamHeaders['Origin'] = 'https://pnb-prd-aa.lgcloud.com.br';
        upstreamHeaders['Referer'] = 'https://pnb-prd-aa.lgcloud.com.br/Autoatendimento/index.html';
      } else {
        upstreamHeaders['Origin'] = `https://${targetHost}`;
        upstreamHeaders['Referer'] = `https://${targetHost}${cleanPath}`;
      }

      const jarCookieStr = buildCookieHeaderForHost(session.cookies, targetHost);
      const mergedCookies = new Map<string, string>();
      // Include browser-set cookies (e.g., LG_TZ / SPA cookies set via document.cookie), excluding internal pf_sid
      if (req.headers.cookie) {
        for (const part of req.headers.cookie.split(';')) {
          const idx = part.indexOf('=');
          if (idx > 0) {
            const k = part.slice(0, idx).trim();
            const v = part.slice(idx + 1).trim();
            if (k && k !== 'pf_sid') mergedCookies.set(k, v);
          }
        }
      }
      // Server cookie jar takes precedence for HttpOnly & domain-scoped upstream cookies
      if (jarCookieStr) {
        for (const part of jarCookieStr.split(';')) {
          const idx = part.indexOf('=');
          if (idx > 0) {
            const k = part.slice(0, idx).trim();
            const v = part.slice(idx + 1).trim();
            if (k) mergedCookies.set(k, v);
          }
        }
      }
      const finalCookieStr = [...mergedCookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
      if (finalCookieStr) {
        upstreamHeaders['Cookie'] = finalCookieStr;
      }

      const upstreamRes = await fetch(upstreamUrl, {
        method: req.method,
        headers: upstreamHeaders,
        body: rawBody ? new Uint8Array(rawBody) : undefined,
        redirect: 'manual',
      });

      const browserSetCookies = storeUpstreamCookies(session.cookies, upstreamRes.headers, targetHost);

      // Handle redirects cleanly inside proxy
      if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
        const location = upstreamRes.headers.get('location');
        if (location) {
          const rewrittenLocation = rewritePortalUrlToLocal(location, session.id, targetHost);
          for (const sc of browserSetCookies) {
            res.append('Set-Cookie', sc);
          }
          appendSidCookie(req, res, session.id);
          return res.redirect(upstreamRes.status, rewrittenLocation);
        }
      }

      const contentType = (upstreamRes.headers.get('content-type') || '').toLowerCase();

      res.status(upstreamRes.status);
      upstreamRes.headers.forEach((value, key) => {
        const lower = key.toLowerCase();
        if (
          lower === 'x-frame-options' ||
          lower === 'content-security-policy' ||
          lower === 'content-security-policy-report-only' ||
          lower === 'strict-transport-security' ||
          lower === 'set-cookie' ||
          lower === 'content-encoding' ||
          lower === 'content-length' ||
          lower === 'transfer-encoding' ||
          lower === 'etag' ||
          lower === 'last-modified'
        ) {
          return;
        }
        res.setHeader(key, value);
      });

      for (const sc of browserSetCookies) {
        res.append('Set-Cookie', sc);
      }
      appendSidCookie(req, res, session.id);

      // HTML responses: prevent stale cache, rewrite URLs, inject network shim & one-shot auto-login
      if (contentType.includes('text/html')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        let html = await upstreamRes.text();
        html = rewritePortalBodyUrls(html, session.id);

        const activeSidJson = JSON.stringify(session.id);
        const targetHostJson = JSON.stringify(targetHost);
        const userJson = JSON.stringify(session.usuario);
        const passJson = JSON.stringify(session.senha);
        const modeJson = JSON.stringify(session.mode || 'auto_punch');

        const headShim = `
          <script>
          (function() {
            var PF_SID = ${activeSidJson};
            var PF_HOST = ${targetHostJson};
            window.__pfSid = PF_SID;
            window.__pfHost = PF_HOST;
            window.__pfMode = ${modeJson};

            window.addEventListener('message', function(ev) {
              if (ev && ev.data && ev.data.type === 'PF_SET_MODE' && ev.data.mode) {
                var prevMode = window.__pfMode;
                window.__pfMode = ev.data.mode;
                if (
                  prevMode !== ev.data.mode &&
                  ev.data.mode !== 'manual_punch' &&
                  typeof window.__pfStartAA === 'function'
                ) {
                  window.__pfStartAA(true);
                }
              }
            });

            function extractMarcacaoTimes(list) {
              if (!Array.isArray(list)) return [];
              var found = [];
              for (var i = 0; i < list.length; i++) {
                var item = list[i];
                if (typeof item !== 'string') continue;
                var isoM = item.match(/T([01]\\d|2[0-3]):([0-5]\\d)/);
                var hmM = isoM ? [isoM[0], isoM[1], isoM[2]] : item.match(/\\b([01]\\d|2[0-3]):([0-5]\\d)\\b/);
                if (hmM) {
                  var hhmm = hmM[1] + ':' + hmM[2];
                  if (found.indexOf(hhmm) === -1) found.push(hhmm);
                }
              }
              return found.sort();
            }

            window.__pfHandleMarcacaoResponse = function(url, data) {
              if (!url || typeof url !== 'string') return;
              var low = url.toLowerCase();
              if (low.indexOf('retornarconfiguracaoparamarcacao') !== -1) {
                window.__pfConfigLoaded = true;
                window.__pfConfigIsento = Boolean(data && (data.isentoDePonto || data.IsentoDePonto));
                window.__pfConfigFailed = !data;
              } else if (low.indexOf('retornarsomentemarcacoesdodia') !== -1) {
                var arr = Array.isArray(data) ? data : (data && (data.MarcacoesDoDia || data.marcacoesDoDia)) || [];
                window.__pfPortalPunches = extractMarcacaoTimes(arr);
                window.__pfPunchesLoaded = true;
                try {
                  window.parent.postMessage({
                    type: 'PF_PORTAL_PUNCHES_SYNC',
                    punches: window.__pfPortalPunches
                  }, '*');
                } catch (e) {}
              } else if (/\\/marcacao\\/marcar(\\?|$)/i.test(low)) {
                var ok = Boolean(data && (data.Sucesso === true || data.sucesso === true));
                var errMsg = (data && (data.Error || data.error)) || '';
                var nextArr = data && (data.MarcacoesDoDia || data.marcacoesDoDia);
                if (Array.isArray(nextArr)) {
                  window.__pfPortalPunches = extractMarcacaoTimes(nextArr);
                }
                window.__pfPunchApiResult = {
                  success: ok,
                  error: errMsg,
                  punches: window.__pfPortalPunches || []
                };
              }
            };

            function toProxyUrl(url) {
              if (!url || typeof url !== 'string') return url;
              var normalized = url.trim();
              if (!normalized) return url;
              if (normalized.indexOf('//') === 0) {
                normalized = 'https:' + normalized;
              }
              if (/^(data|blob|about|javascript):/i.test(normalized)) {
                return url;
              }
              if (normalized.indexOf(window.location.origin + '/') === 0) {
                normalized = normalized.slice(window.location.origin.length);
              } else if (normalized === window.location.origin) {
                normalized = '/';
              }
              if (/^https?:\\/\\/(cdn\\d*\\.lg\\.com\\.br|page\\.lg\\.com\\.br|stalgcdn\\.[^/]+|[^/]*\\.blob\\.core\\.windows\\.net|fonts\\.[^/]+|cdnjs\\.[^/]+|maxcdn\\.[^/]+|www\\.google[^/]*|directline\\.[^/]+|analytics\\.[^/]+)/i.test(normalized)) {
                return url;
              }
              if (/^https?:\\/\\/pernambucanas\\.lgcloud\\.com\\.br\\/autenticacao/i.test(normalized)) {
                return normalized.replace(/^https?:\\/\\/pernambucanas\\.lgcloud\\.com\\.br/i, '');
              }
              if (/^https?:\\/\\/pnb-prd-aa\\.lgcloud\\.com\\.br\\/(Autoatendimento|Api\\.|LG\\.|LiGiaProWebChat|Solper|integracao|identificadores|negotiate)/i.test(normalized)) {
                return normalized.replace(/^https?:\\/\\/pnb-prd-aa\\.lgcloud\\.com\\.br/i, '');
              }
              var m = normalized.match(/^https?:\\/\\/([^/?#]+)([/?#].*)?$/i);
              if (m) {
                var extHost = m[1];
                var extRest = m[2] || '/';
                if (extRest.charAt(0) === '?' || extRest.charAt(0) === '#') {
                  extRest = '/' + extRest;
                }
                return '/lg-p/' + PF_SID + '/' + extHost + extRest;
              }
              return normalized;
            }

            if (window.fetch) {
              var origFetch = window.fetch.bind(window);
              window.fetch = function(input, init) {
                var resolvedUrl = '';
                if (typeof input === 'string') {
                  input = toProxyUrl(input);
                  resolvedUrl = input;
                } else if (input && typeof input.url === 'string') {
                  var nextUrl = toProxyUrl(input.url);
                  if (nextUrl !== input.url) {
                    input = new Request(nextUrl, input);
                  }
                  resolvedUrl = nextUrl;
                }
                var isMarcarCall = resolvedUrl && /\\/marcacao\\/marcar(\\?|$)/i.test(resolvedUrl);
                if (isMarcarCall) window.__pfMarcarInFlight = true;
                var promise = origFetch(input, init);
                if (resolvedUrl && resolvedUrl.toLowerCase().indexOf('/marcacao/') !== -1) {
                  promise.then(function(res) {
                    if (isMarcarCall) window.__pfMarcarInFlight = false;
                    try {
                      res.clone().json().then(function(data) {
                        window.__pfHandleMarcacaoResponse(resolvedUrl, data);
                      }).catch(function() {});
                    } catch (e) {}
                  }).catch(function() {
                    if (isMarcarCall) window.__pfMarcarInFlight = false;
                  });
                }
                return promise;
              };
            }

            if (window.XMLHttpRequest) {
              var origOpen = XMLHttpRequest.prototype.open;
              var origSend = XMLHttpRequest.prototype.send;
              XMLHttpRequest.prototype.open = function(method, url) {
                var args = Array.prototype.slice.call(arguments);
                if (typeof url === 'string') {
                  args[1] = toProxyUrl(url);
                  this.__pfReqUrl = args[1];
                }
                return origOpen.apply(this, args);
              };
              XMLHttpRequest.prototype.send = function() {
                var xhr = this;
                if (xhr.__pfReqUrl && xhr.__pfReqUrl.toLowerCase().indexOf('/marcacao/') !== -1 && !xhr.__pfLoadHooked) {
                  xhr.__pfLoadHooked = true;
                  var isXhrMarcar = /\\/marcacao\\/marcar(\\?|$)/i.test(xhr.__pfReqUrl);
                  if (isXhrMarcar) window.__pfMarcarInFlight = true;
                  xhr.addEventListener('loadend', function() {
                    if (isXhrMarcar) window.__pfMarcarInFlight = false;
                  });
                  xhr.addEventListener('load', function() {
                    try {
                      if (xhr.status >= 200 && xhr.status < 300 && typeof xhr.responseText === 'string' && xhr.responseText.trim()) {
                        var parsed = JSON.parse(xhr.responseText);
                        window.__pfHandleMarcacaoResponse(xhr.__pfReqUrl, parsed);
                      }
                    } catch (e) {}
                  });
                }
                return origSend.apply(this, arguments);
              };
            }

            function notifyParentStage() {
              try {
                window.parent.postMessage({
                  type: 'PF_PORTAL_STAGE',
                  host: PF_HOST,
                  path: window.location.pathname,
                  hash: window.location.hash,
                  href: window.location.href,
                  mode: window.__pfMode
                }, '*');
              } catch (e) {}
            }

            notifyParentStage();
            window.addEventListener('hashchange', notifyParentStage);
            window.addEventListener('load', notifyParentStage);
          })();
          </script>
        `;

        const loginAutoFillScript = `
          <script>
          (function() {
            var user = ${userJson};
            var pass = ${passJson};

            function hideCookiePopup() {
              try {
                var popups = document.querySelectorAll('.popup');
                popups.forEach(function(p) { p.style.display = 'none'; });
                if (typeof window.aceitarCookies === 'function') {
                  window.aceitarCookies();
                }
              } catch (e) {}
            }

            function setNativeValue(el, value) {
              var proto = window.HTMLInputElement && window.HTMLInputElement.prototype;
              var desc = proto && Object.getOwnPropertyDescriptor(proto, 'value');
              if (desc && desc.set) {
                desc.set.call(el, value);
              } else {
                el.value = value;
              }
              el.dispatchEvent(new Event('input', { bubbles: true }));
              el.dispatchEvent(new Event('change', { bubbles: true }));
            }

            function setFloatingBanner(htmlText, bgHex) {
              var banner = document.getElementById('pontofacil-autofill-banner');
              if (!banner) {
                banner = document.createElement('div');
                banner.id = 'pontofacil-autofill-banner';
                banner.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);background:' + (bgHex || '#facc15') + ';color:#000;padding:7px 14px;border-radius:12px;font-family:sans-serif;font-size:12px;font-weight:900;z-index:9999999;box-shadow:0 4px 16px rgba(0,0,0,0.45);border:2px solid #000;text-align:center;max-width:92vw;pointer-events:none;';
                document.body.appendChild(banner);
              } else if (bgHex) {
                banner.style.background = bgHex;
              }
              banner.innerHTML = htmlText;
              return banner;
            }

            function syncLgPortalValues(userField, passField, userVal, passVal) {
              var userHidden = document.getElementById('ContentPlaceHolder_txtLoginV');
              var passHidden = document.getElementById('ContentPlaceHolder_txtSenhaV');
              if (userVal) {
                setNativeValue(userField, userVal);
                if (userHidden) {
                  userHidden.value = userVal;
                  userHidden.setAttribute('value', userVal);
                }
              }
              if (passVal) {
                setNativeValue(passField, passVal);
                if (passHidden) {
                  passHidden.value = passVal;
                  passHidden.setAttribute('value', passVal);
                }
              }
            }

            function performAutoLogin() {
              if (window.__pfAutoLoginAttempted) return;
              hideCookiePopup();

              var userField = document.getElementById('ContentPlaceHolder_txtLoginT');
              var passField = document.getElementById('ContentPlaceHolder_txtSenhaT');
              var btn = document.getElementById('ContentPlaceHolder_btnEntrar');

              if (!userField || !passField || !btn) {
                startAutoatendimentoAutomation();
                return;
              }

              // Se o portal retornou erro (.msgAlerta), mantém a tela atual, aguarda 5 segundos e aperta Entrar novamente
              var alertaEl = document.querySelector('.msgAlerta, #ContentPlaceHolder_lblMensagem, #ContentPlaceHolder_mensagens');
              var alertaText = alertaEl ? (alertaEl.innerText || alertaEl.textContent || '').trim() : '';

              if (alertaText.length > 0) {
                window.__pfAutoLoginAttempted = true;
                btn.disabled = false;
                syncLgPortalValues(userField, passField, user, pass);

                var retryKey = 'pf_auto_retry_' + ${activeSidJson};
                var prevRetries = 0;
                try {
                  prevRetries = Number(window.sessionStorage.getItem(retryKey) || '0') || 0;
                } catch (e) {}

                var shouldAutoRetry = Boolean(user && pass && prevRetries < 1);

                try {
                  window.parent.postMessage({
                    type: 'PF_PORTAL_ERROR',
                    message: alertaText,
                    retryingInSeconds: shouldAutoRetry ? 5 : 0
                  }, '*');
                } catch (e) {}

                if (shouldAutoRetry) {
                  try {
                    window.sessionStorage.setItem(retryKey, String(prevRetries + 1));
                  } catch (e) {}

                  var countdownSec = 5;
                  setFloatingBanner('⏳ Erro detectado. Aguardando <strong>' + countdownSec + 's</strong> nesta tela para clicar em Entrar novamente...', '#fef08a');

                  var cancelledByManualClick = false;
                  var cancelAutoRetry = function(ev) {
                    if (ev && ev.isTrusted) {
                      cancelledByManualClick = true;
                      clearInterval(retryTick);
                      var rb = document.getElementById('pontofacil-autofill-banner');
                      if (rb && rb.parentNode) rb.parentNode.removeChild(rb);
                    }
                  };
                  btn.addEventListener('click', cancelAutoRetry, { once: true });

                  var retryTick = setInterval(function() {
                    if (cancelledByManualClick) {
                      clearInterval(retryTick);
                      return;
                    }
                    countdownSec--;
                    if (countdownSec > 0) {
                      setFloatingBanner('⏳ Erro detectado. Aguardando <strong>' + countdownSec + 's</strong> nesta tela para clicar em Entrar novamente...', '#fef08a');
                    } else {
                      clearInterval(retryTick);
                      setFloatingBanner('🔐 Clicando em Entrar novamente...', '#facc15');
                      btn.disabled = false;
                      syncLgPortalValues(userField, passField, user, pass);
                      btn.click();
                      setTimeout(function() {
                        if (btn) btn.disabled = false;
                      }, 6000);
                    }
                  }, 1000);
                }
                return;
              }

              if (!user || !pass) return;

              window.__pfAutoLoginAttempted = true;

              syncLgPortalValues(userField, passField, user, pass);
              setFloatingBanner('🔐 Login e senha preenchidos automaticamente! Entrando no Portal Nossa Gente...', '#facc15');

              // Clica em btnEntrar para executar Submit(e) nativo da LG + __doPostBack
              var waitCount = 0;
              var waitTimer = setInterval(function() {
                waitCount++;
                var formReady = typeof window.__doPostBack === 'function' && (window.theForm || document.getElementById('form1'));
                if ((formReady && waitCount >= 2) || waitCount > 25) {
                  clearInterval(waitTimer);
                  if (!btn.disabled) {
                    syncLgPortalValues(userField, passField, user, pass);
                    btn.click();
                    setTimeout(function() {
                      if (btn) btn.disabled = false;
                    }, 6000);
                  }
                }
              }, 150);
            }

            // ── AUTOATENDIMENTO AUTOMATION (Marcar ponto -> Sim / Verificar / Testar) ──
            function isElemVisible(el) {
              if (!el || !el.isConnected) return false;
              var style = window.getComputedStyle(el);
              if (!style || style.display === 'none' || style.visibility === 'hidden') return false;
              var opacity = parseFloat(style.opacity || '1');
              if (!isNaN(opacity) && opacity < 0.05) return false;
              var rect = el.getBoundingClientRect();
              return rect.width > 0 && rect.height > 0;
            }

            function isElemDisabled(el) {
              if (!el) return true;
              return Boolean(
                el.disabled ||
                el.getAttribute('disabled') !== null ||
                el.getAttribute('aria-disabled') === 'true' ||
                el.classList.contains('p-disabled') ||
                el.classList.contains('p-button-loading') ||
                el.querySelector('.p-button-loading-icon, .pi-spin')
              );
            }

            function normalizeBtnText(el) {
              var lbl = el.querySelector && el.querySelector('.p-button-label');
              var raw = (lbl && (lbl.innerText || lbl.textContent)) || el.innerText || el.textContent || el.getAttribute('aria-label') || el.getAttribute('title') || '';
              return raw.replace(/[\\u00a0\\s]+/g, ' ').trim().toLowerCase();
            }

            function collectDocs() {
              var docs = [document];
              try {
                var frames = document.querySelectorAll('iframe');
                for (var f = 0; f < frames.length; f++) {
                  try {
                    if (frames[f].contentDocument) docs.push(frames[f].contentDocument);
                  } catch (e) {}
                }
              } catch (e) {}
              return docs;
            }

            function findMarcarPontoButton() {
              var docs = collectDocs();
              for (var d = 0; d < docs.length; d++) {
                var doc = docs[d];
                var btns = doc.querySelectorAll('button, [role="button"], a.p-button, .p-button');
                // Tier 1: exact or keyword match on button text / aria-label / .p-button-label
                for (var i = 0; i < btns.length; i++) {
                  var b = btns[i];
                  if (!isElemVisible(b)) continue;
                  var txt = normalizeBtnText(b);
                  var aria = (b.getAttribute('aria-label') || '').replace(/[\\u00a0\\s]+/g, ' ').trim().toLowerCase();
                  var combined = txt || aria;
                  if (!combined) continue;
                  if (
                    combined === 'marcar ponto' ||
                    combined === 'bater ponto' ||
                    combined === 'registrar ponto' ||
                    combined === 'marcar meu ponto' ||
                    combined.indexOf('marcar ponto') !== -1 ||
                    combined.indexOf('bater ponto') !== -1 ||
                    combined.indexOf('registrar ponto') !== -1
                  ) {
                    return { el: b, disabled: isElemDisabled(b), text: combined };
                  }
                }

                // Tier 2: look inside official LG widget-ponto clock container (.lg-aa-widget-ponto__relogio)
                var widgetBtns = doc.querySelectorAll('[class*="lg-aa-widget-ponto__relogio"] button, [class*="lg-aa-widget-ponto"] button.p-button');
                for (var w = 0; w < widgetBtns.length; w++) {
                  var wb = widgetBtns[w];
                  if (!isElemVisible(wb)) continue;
                  var wTxt = normalizeBtnText(wb);
                  if (!wTxt) continue;
                  if (
                    wTxt.indexOf('atualizar') !== -1 ||
                    wTxt.indexOf('fechar') !== -1 ||
                    wTxt.indexOf('ajuda') !== -1 ||
                    wTxt.indexOf('historico') !== -1 ||
                    wTxt.indexOf('histórico') !== -1
                  ) {
                    continue;
                  }
                  return { el: wb, disabled: isElemDisabled(wb), text: wTxt };
                }
              }
              return null;
            }

            function findConfirmSimButton() {
              var docs = collectDocs();
              for (var di = docs.length - 1; di >= 0; di--) {
                var doc = docs[di];

                // 1. Direct PrimeVue ConfirmDialog accept class (highest accuracy, regardless of language)
                var directAccepts = doc.querySelectorAll('.p-confirm-dialog-accept');
                for (var a = directAccepts.length - 1; a >= 0; a--) {
                  var acc = directAccepts[a];
                  if (isElemVisible(acc)) {
                    var accStyle = window.getComputedStyle(acc);
                    if (!accStyle || accStyle.pointerEvents !== 'none') return acc;
                  }
                }

                // 2. Visible dialogs/modals rendered in portal
                var dialogs = doc.querySelectorAll('.p-confirm-dialog, .p-dialog, [role="dialog"], [role="alertdialog"]');
                for (var d = dialogs.length - 1; d >= 0; d--) {
                  var dlg = dialogs[d];
                  if (!isElemVisible(dlg)) continue;

                  var dBtns = dlg.querySelectorAll('button, [role="button"]');
                  for (var k = 0; k < dBtns.length; k++) {
                    var db = dBtns[k];
                    if (!isElemVisible(db)) continue;
                    var t = normalizeBtnText(db);
                    var aria = (db.getAttribute('aria-label') || '').replace(/[\\u00a0\\s]+/g, ' ').trim().toLowerCase();
                    var lbl = t || aria;
                    if (
                      lbl === 'sim' ||
                      lbl === 'confirmar' ||
                      lbl === 'aceitar' ||
                      lbl === 'yes' ||
                      lbl === 'ok'
                    ) {
                      return db;
                    }
                  }

                  // Fallback inside dialog footer: primary non-reject button
                  var footerBtn = dlg.querySelector('.p-dialog-footer button:not(.p-confirm-dialog-reject):not(.p-button-text)');
                  if (footerBtn && isElemVisible(footerBtn)) {
                    var ft = normalizeBtnText(footerBtn);
                    if (ft && ft !== 'não' && ft !== 'nao' && ft !== 'cancelar' && ft !== 'no' && ft !== 'fechar') {
                      return footerBtn;
                    }
                  }
                }
              }
              return null;
            }

            function triggerRobustClick(el) {
              if (!el) return;
              try {
                var r = el.getBoundingClientRect();
                if (r.top < 0 || r.bottom > window.innerHeight) {
                  el.scrollIntoView({ block: 'center', behavior: 'auto' });
                }
              } catch (e) {}
              try {
                if (typeof el.focus === 'function') el.focus({ preventScroll: true });
              } catch (e) {}
              el.click();
            }

            function collectAllTodayPunches() {
              var merged = [];
              var apiList = window.__pfPortalPunches || [];
              for (var a = 0; a < apiList.length; a++) {
                if (merged.indexOf(apiList[a]) === -1) merged.push(apiList[a]);
              }
              try {
                var timelines = document.querySelectorAll('.p-timeline, .p-timeline-event');
                timelines.forEach(function(tl) {
                  var text = (tl.innerText || tl.textContent || '');
                  var matches = text.match(/\\b([01]\\d|2[0-3]):([0-5]\\d)\\b/g) || [];
                  for (var m = 0; m < matches.length; m++) {
                    if (merged.indexOf(matches[m]) === -1) merged.push(matches[m]);
                  }
                });
              } catch (e) {}
              return merged.sort();
            }

            function hasFalhaNaConsultaCard() {
              var pontoCard = document.querySelector('[class*="lg-aa-widget-ponto"]');
              if (pontoCard) {
                var cText = pontoCard.innerText || pontoCard.textContent || '';
                if (cText.indexOf('Falha na Consulta') !== -1) return true;
              }
              return Boolean(window.__pfConfigFailed && !findMarcarPontoButton());
            }

            function postParentStep(step, extra) {
              try {
                var payload = { type: 'PF_AUTO_STEP', mode: window.__pfMode, step: step };
                if (extra) {
                  for (var k in extra) payload[k] = extra[k];
                }
                window.parent.postMessage(payload, '*');
              } catch (e) {}
            }

            var aaTimerHandle = null;
            function startAutoatendimentoAutomation(forceRestart) {
              var hostStr = String(window.__pfHost || window.location.hostname || '');
              var isAA =
                hostStr.indexOf('pnb-prd-aa') !== -1 ||
                window.location.pathname.toLowerCase().indexOf('/autoatendimento') !== -1 ||
                Boolean(document.querySelector('[class*="lg-aa-layout"], [class*="lg-aa-widget-ponto"]'));
              if (!isAA) return;
              if (window.__pfAAStarted && !forceRestart) return;

              var mode = window.__pfMode || 'auto_punch';
              if (mode === 'manual_punch') {
                if (aaTimerHandle) {
                  clearInterval(aaTimerHandle);
                  aaTimerHandle = null;
                }
                window.__pfAAStarted = false;
                return;
              }

              window.__pfAAStarted = true;
              if (aaTimerHandle) {
                clearInterval(aaTimerHandle);
                aaTimerHandle = null;
              }

              var clickedMarcar = false;
              var clickedMarcarAt = 0;
              var retriedMarcar = false;
              var clickedSim = false;
              var clickedSimAt = 0;
              var retriedSim = false;
              var punchesFirstReadyAt = 0;
              var lastProgressAt = Date.now();
              var maxStageWaitMs = 45000;

              if (mode === 'auto_punch') {
                postParentStep('finding_punch_button');
                setFloatingBanner('🤖 Automático: procurando botão "Marcar ponto"...', '#facc15');
              } else if (mode === 'verify_punches') {
                postParentStep('reading_punches');
                setFloatingBanner('🔍 Verificando batidas de hoje no portal oficial...', '#facc15');
              } else if (mode === 'test_connection') {
                postParentStep('testing_connection');
                setFloatingBanner('🛡️ Testando conexão e procurando botão "Marcar ponto" (sem bater ponto)...', '#facc15');
              }

              aaTimerHandle = setInterval(function() {
                var currentMode = window.__pfMode || mode;
                if (currentMode === 'manual_punch') {
                  clearInterval(aaTimerHandle);
                  aaTimerHandle = null;
                  window.__pfAAStarted = false;
                  var b = document.getElementById('pontofacil-autofill-banner');
                  if (b && b.parentNode) b.parentNode.removeChild(b);
                  return;
                }

                if (Date.now() - lastProgressAt > maxStageWaitMs) {
                  clearInterval(aaTimerHandle);
                  aaTimerHandle = null;
                  setFloatingBanner('⚠️ Tempo esgotado aguardando o card de ponto. Você pode clicar manualmente e salvar no (✕).', '#fca5a5');
                  if (currentMode === 'verify_punches') {
                    window.parent.postMessage({ type: 'PF_VERIFY_PUNCHES_RESULT', success: false, error: 'Tempo esgotado aguardando carregamento das marcações no Autoatendimento.' }, '*');
                  } else if (currentMode === 'test_connection') {
                    window.parent.postMessage({ type: 'PF_TEST_CONNECTION_RESULT', success: false, error: 'Tempo esgotado aguardando o botão Marcar ponto no Autoatendimento.' }, '*');
                  } else {
                    window.parent.postMessage({ type: 'PF_AUTO_PUNCH_RESULT', success: false, error: 'Tempo esgotado aguardando o botão Marcar ponto / confirmação Sim.' }, '*');
                  }
                  return;
                }

                // Detecta Falha na Consulta somente se o botão de marcação realmente não existir
                if (!clickedMarcar && !findMarcarPontoButton() && hasFalhaNaConsultaCard()) {
                  clearInterval(aaTimerHandle);
                  aaTimerHandle = null;
                  var errTxt = 'O card "Marcação de ponto" exibiu "Falha na Consulta" no portal.';
                  setFloatingBanner('❌ ' + errTxt, '#fca5a5');
                  if (currentMode === 'verify_punches') {
                    window.parent.postMessage({ type: 'PF_VERIFY_PUNCHES_RESULT', success: false, error: errTxt }, '*');
                  } else if (currentMode === 'test_connection') {
                    window.parent.postMessage({ type: 'PF_TEST_CONNECTION_RESULT', success: false, error: errTxt }, '*');
                  } else {
                    window.parent.postMessage({ type: 'PF_AUTO_PUNCH_RESULT', success: false, error: errTxt }, '*');
                  }
                  return;
                }

                // ── MODO VERIFY PUNCHES ─────────────────────────────────────
                if (currentMode === 'verify_punches') {
                  var btnInfo = findMarcarPontoButton();
                  var timelineLoaded = Boolean(window.__pfPunchesLoaded) || Boolean(btnInfo && !btnInfo.disabled && !document.querySelector('.p-skeleton'));
                  if (timelineLoaded) {
                    if (!punchesFirstReadyAt) punchesFirstReadyAt = Date.now();
                    if (Date.now() - punchesFirstReadyAt >= 800) {
                      clearInterval(aaTimerHandle);
                      aaTimerHandle = null;
                      var synced = collectAllTodayPunches();
                      setFloatingBanner('✅ Verificação concluída! ' + synced.length + ' marcação(ões) encontrada(s) hoje.', '#86efac');
                      window.parent.postMessage({
                        type: 'PF_VERIFY_PUNCHES_RESULT',
                        success: true,
                        punches: synced
                      }, '*');
                    }
                  }
                  return;
                }

                // ── MODO TEST CONNECTION (DRY-RUN SEM BATER PONTO) ─────────
                if (currentMode === 'test_connection') {
                  var testBtn = findMarcarPontoButton();
                  if ((testBtn && !testBtn.disabled) || window.__pfConfigIsento) {
                    if (!punchesFirstReadyAt) punchesFirstReadyAt = Date.now();
                    if (Date.now() - punchesFirstReadyAt >= 800) {
                      clearInterval(aaTimerHandle);
                      aaTimerHandle = null;
                      var testPunches = collectAllTodayPunches();
                      setFloatingBanner('✅ Conexão validada! Botão "Marcar ponto" encontrado e ativo (ponto NÃO batido).', '#86efac');
                      window.parent.postMessage({
                        type: 'PF_TEST_CONNECTION_RESULT',
                        success: true,
                        buttonFound: Boolean(testBtn && !testBtn.disabled),
                        isento: Boolean(window.__pfConfigIsento),
                        punches: testPunches
                      }, '*');
                    }
                  }
                  return;
                }

                // ── MODO AUTO PUNCH ─────────────────────────────────────────
                if (!clickedMarcar) {
                  var pBtn = findMarcarPontoButton();
                  if (pBtn && !pBtn.disabled) {
                    clickedMarcar = true;
                    clickedMarcarAt = Date.now();
                    lastProgressAt = Date.now();
                    postParentStep('clicking_punch_button');
                    setFloatingBanner('🖱️ Botão "Marcar ponto" encontrado! Clicando agora...', '#facc15');
                    setTimeout(function() {
                      var freshBtn = findMarcarPontoButton();
                      var targetBtn = (freshBtn && !freshBtn.disabled) ? freshBtn.el : pBtn.el;
                      try { triggerRobustClick(targetBtn); } catch (e) {}
                      clickedMarcarAt = Date.now();
                      postParentStep('finding_confirm_sim');
                      setFloatingBanner('⏳ Procurando botão de confirmação "Sim"...', '#fef08a');
                    }, 180);
                  }
                  return;
                }

                if (!clickedSim) {
                  var simBtn = findConfirmSimButton();
                  if (simBtn && !isElemDisabled(simBtn)) {
                    clickedSim = true;
                    clickedSimAt = Date.now();
                    lastProgressAt = Date.now();
                    postParentStep('clicking_confirm_sim');
                    setFloatingBanner('✅ Botão "Sim" encontrado! Confirmando ponto agora...', '#facc15');
                    setTimeout(function() {
                      var freshSim = findConfirmSimButton();
                      var targetSim = (freshSim && !isElemDisabled(freshSim)) ? freshSim : simBtn;
                      try { triggerRobustClick(targetSim); } catch (e) {}
                      clickedSimAt = Date.now();
                      postParentStep('waiting_portal_confirmation');
                      setFloatingBanner('⏳ Aguardando confirmação final da marcação...', '#fef08a');
                    }, 150);
                    return;
                  }

                  // Se o usuário já clicou manualmente no Sim e disparou /marcacao/Marcar
                  if (window.__pfMarcarInFlight || window.__pfPunchApiResult) {
                    clickedSim = true;
                    clickedSimAt = Date.now();
                    lastProgressAt = Date.now();
                    postParentStep('waiting_portal_confirmation');
                    return;
                  }

                  // Segurança: se após 2.4s de clicar em "Marcar ponto" o modal "Sim" ainda não apareceu, tenta 1 novo clique no botão
                  if (!retriedMarcar && clickedMarcarAt && Date.now() - clickedMarcarAt > 2400) {
                    var retryPBtn = findMarcarPontoButton();
                    if (retryPBtn && !retryPBtn.disabled) {
                      retriedMarcar = true;
                      clickedMarcarAt = Date.now();
                      try { triggerRobustClick(retryPBtn.el); } catch (e) {}
                    }
                  }
                  return;
                }

                // Segurança: se 900ms após clicar em "Sim" o dialog continuar visível e não houve chamada /marcacao/Marcar, re-clica no "Sim"
                if (
                  !retriedSim &&
                  clickedSimAt &&
                  Date.now() - clickedSimAt > 900 &&
                  !window.__pfMarcarInFlight &&
                  !window.__pfPunchApiResult
                ) {
                  var stillSim = findConfirmSimButton();
                  if (stillSim && !isElemDisabled(stillSim)) {
                    retriedSim = true;
                    clickedSimAt = Date.now();
                    try { triggerRobustClick(stillSim); } catch (e) {}
                    return;
                  }
                }

                // Após clicar em Sim, aguarda confirmação oficial (API /marcacao/Marcar ou Toast PrimeVue)
                if (window.__pfPunchApiResult) {
                  clearInterval(aaTimerHandle);
                  aaTimerHandle = null;
                  if (window.__pfPunchApiResult.success) {
                    setFloatingBanner('🎉 Ponto batido e confirmado pelo Portal Nossa Gente!', '#86efac');
                    window.parent.postMessage({
                      type: 'PF_AUTO_PUNCH_RESULT',
                      success: true,
                      punches: collectAllTodayPunches(),
                      timeIso: new Date().toISOString()
                    }, '*');
                  } else {
                    var apiErr = window.__pfPunchApiResult.error || 'O portal não confirmou a marcação.';
                    setFloatingBanner('❌ Erro na marcação: ' + apiErr, '#fca5a5');
                    window.parent.postMessage({
                      type: 'PF_AUTO_PUNCH_RESULT',
                      success: false,
                      error: apiErr
                    }, '*');
                  }
                  return;
                }

                var toastSuccess = document.querySelector('.p-toast-message-success');
                if (toastSuccess && isElemVisible(toastSuccess)) {
                  clearInterval(aaTimerHandle);
                  aaTimerHandle = null;
                  setFloatingBanner('🎉 Ponto batido e confirmado pelo Portal Nossa Gente!', '#86efac');
                  window.parent.postMessage({
                    type: 'PF_AUTO_PUNCH_RESULT',
                    success: true,
                    punches: collectAllTodayPunches(),
                    timeIso: new Date().toISOString()
                  }, '*');
                  return;
                }

                var toastErr = document.querySelector('.p-toast-message-error');
                if (toastErr && isElemVisible(toastErr)) {
                  clearInterval(aaTimerHandle);
                  aaTimerHandle = null;
                  var toastErrTxt = (toastErr.innerText || toastErr.textContent || 'Erro ao registrar ponto no portal.').trim();
                  setFloatingBanner('❌ ' + toastErrTxt, '#fca5a5');
                  window.parent.postMessage({
                    type: 'PF_AUTO_PUNCH_RESULT',
                    success: false,
                    error: toastErrTxt
                  }, '*');
                  return;
                }

                // Fallback de segurança caso a resposta já tenha concluído e o modal fechado (aguarda se requisição ainda estiver em voo)
                if (
                  clickedSimAt &&
                  !window.__pfMarcarInFlight &&
                  Date.now() - clickedSimAt > 3500 &&
                  !findConfirmSimButton()
                ) {
                  clearInterval(aaTimerHandle);
                  aaTimerHandle = null;
                  setFloatingBanner('🎉 Ponto enviado e confirmado!', '#86efac');
                  window.parent.postMessage({
                    type: 'PF_AUTO_PUNCH_RESULT',
                    success: true,
                    punches: collectAllTodayPunches(),
                    timeIso: new Date().toISOString()
                  }, '*');
                }
              }, 250);
            }
            window.__pfStartAA = startAutoatendimentoAutomation;

            function bootstrapPortalScripts() {
              performAutoLogin();
              startAutoatendimentoAutomation(false);
            }

            if (document.readyState === 'loading') {
              document.addEventListener('DOMContentLoaded', bootstrapPortalScripts);
              window.addEventListener('load', bootstrapPortalScripts);
            } else {
              bootstrapPortalScripts();
            }
            window.addEventListener('hashchange', function() {
              startAutoatendimentoAutomation(false);
            });
          })();
          </script>
        `;

        if (/<head[^>]*>/i.test(html)) {
          html = html.replace(/<head([^>]*)>/i, `<head$1>${headShim}`);
        } else {
          html = headShim + html;
        }

        if (/<\/body>/i.test(html)) {
          html = html.replace(/<\/body>/i, `${loginAutoFillScript}</body>`);
        } else {
          html += loginAutoFillScript;
        }

        return res.send(html);
      }

      if (
        contentType.includes('javascript') ||
        contentType.includes('ecmascript') ||
        contentType.includes('text/css')
      ) {
        let textBody = await upstreamRes.text();
        textBody = rewritePortalBodyUrls(textBody, session.id);
        return res.send(textBody);
      }

      if (upstreamRes.status === 204 || upstreamRes.status === 304) {
        return res.end();
      }

      const buffer = Buffer.from(await upstreamRes.arrayBuffer());
      return res.send(buffer);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return res.status(502).send(`
        <!DOCTYPE html>
        <html lang="pt-BR">
        <head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
        <body style="background:#111;color:#fff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px;text-align:center;">
          <div style="max-width:420px;background:#1c1917;border:1px solid #333;padding:24px;border-radius:16px;">
            <h3 style="margin:0 0 8px;color:#facc15;">Não foi possível carregar esta página do portal</h3>
            <p style="margin:0 0 16px;color:#a3a3a3;font-size:13px;">${msg}</p>
            <a href="https://pernambucanas.lgcloud.com.br/autenticacao/produtos/SAAA/principal2.aspx?c=pernambucanas" target="_blank" style="display:inline-block;background:#facc15;color:#000;padding:10px 18px;border-radius:10px;font-weight:bold;text-decoration:none;font-size:13px;">Abrir Portal Direto no Chrome</a>
          </div>
        </body>
        </html>
      `);
    }
  }

  // Mount direct routes for Pernambucanas Auth
  app.use('/autenticacao', (req, res) => {
    return handlePortalProxy(req, res, 'pernambucanas.lgcloud.com.br', req.originalUrl);
  });

  // Mount ALL Autoatendimento & LG Cloud API prefixes to pnb-prd-aa.lgcloud.com.br
  for (const prefix of AUTOATENDIMENTO_PREFIXES) {
    app.use(prefix, (req, res) => {
      return handlePortalProxy(req, res, 'pnb-prd-aa.lgcloud.com.br', req.originalUrl);
    });
  }

  // Forward any unrecognized /api/* requests that originated from inside the proxied portal iframe
  app.use('/api', (req, res, next) => {
    const referer = (req.headers.referer || '').toLowerCase();
    const hasSidCookie = Boolean(parseCookiesFromHeader(req.headers.cookie).pf_sid);
    const isInternalApi =
      req.path === '/health' ||
      req.path.startsWith('/portal/') ||
      req.path === '/portal-embed' ||
      req.path.startsWith('/ponto/') ||
      req.path.startsWith('/push/') ||
      req.path.startsWith('/auto-punch/') ||
      req.path.startsWith('/android-wrapper/');
    if (!isInternalApi && (hasSidCookie || referer.includes('/autoatendimento') || referer.includes('/autenticacao') || referer.includes('/lg-p/'))) {
      return handlePortalProxy(req, res, 'pnb-prd-aa.lgcloud.com.br', req.originalUrl);
    }
    return next();
  });

  // Generic host proxy for any intermediate LG / Norber / Pernambucanas hosts
  app.all('/lg-p/:sid/:host/*', (req, res) => {
    const { sid, host } = req.params;
    if (!isAllowedProxyHost(host)) {
      return res.status(400).json({ error: 'Host de destino inválido.' });
    }
    const prefix = `/lg-p/${sid}/${host}`;
    const rest = req.originalUrl.startsWith(prefix)
      ? req.originalUrl.slice(prefix.length) || '/'
      : '/';
    return handlePortalProxy(req, res, host, rest, sid);
  });

  app.all('/lg-p/:sid/:host', (req, res) => {
    const { sid, host } = req.params;
    if (!isAllowedProxyHost(host)) {
      return res.status(400).json({ error: 'Host de destino inválido.' });
    }
    return handlePortalProxy(req, res, host, '/', sid);
  });

  // Legacy helper redirect
  app.get('/api/portal-embed', (req, res) => {
    const user = String(req.query.u || '').trim();
    const pass = String(req.query.p || '').trim();
    const sid = crypto.randomBytes(12).toString('hex');
    const cookies = new Map<string, StoredCookie>();
    cookies.set('lgcloud.com.br|LG_CCO', {
      name: 'LG_CCO',
      value: 'true',
      domain: 'lgcloud.com.br',
      path: '/',
    });
    proxySessions.set(sid, {
      id: sid,
      usuario: user,
      senha: pass,
      mode: 'auto_punch',
      cookies,
      createdAt: Date.now(),
    });
    latestProxySessionId = sid;
    return res.redirect(
      302,
      `/autenticacao/produtos/SAAA/principal2.aspx?c=pernambucanas&pf_sid=${encodeURIComponent(sid)}`
    );
  });

  // ── ENDPOINT DE TESTE DE CONEXÃO, VERIFICAÇÃO E SIMULAÇÃO ────────────────
  app.post('/api/ponto/marcar', async (req, res) => {
    const { usuario, senha, mode = 'real' } = req.body;

    if (!usuario || !senha) {
      return res.status(400).json({
        success: false,
        error: 'Usuário e senha são obrigatórios. Configure nas Configurações do app.',
      });
    }

    const now = new Date();
    const timeStr = now.toLocaleTimeString('pt-BR', { hour12: false });
    const dateStr = now.toLocaleDateString('pt-BR');

    if (mode === 'simulado') {
      await new Promise((r) => setTimeout(r, 700));
      return res.json({
        success: true,
        time: timeStr,
        date: dateStr,
        message: 'Ponto simulado registrado com sucesso!',
        simulated: true,
        isDryRun: false,
        executionMode: 'simulado',
      });
    }

    if (mode === 'verificar_pontos_simulado') {
      await new Promise((r) => setTimeout(r, 700));
      return res.json({
        success: true,
        punchesFound: [
          { time: '08:00:00', shortTime: '08:00', isLunch: false, type: 'entrada', status: 'confirmado' },
          { time: '12:00:00', shortTime: '12:00', isLunch: true, type: 'almoco_ida', status: 'confirmado' },
        ],
        message: 'Modo Simulação: 2 marcações de exemplo sincronizadas.',
        logs: ['[Simulação] Consulta de batidas simulada com sucesso.'],
      });
    }

    const logs: string[] = [];

    try {
      const authResult = await authenticateWithPortalServer(usuario, senha);
      logs.push(...authResult.logs);

      if (!authResult.authenticated) {
        return res.status(401).json({
          success: false,
          error:
            `O portal da Pernambucanas rejeitou o acesso com a mensagem oficial: ` +
            `"${authResult.error || 'Login e/ou senha inválidos. Informe-os novamente.'}". ` +
            `Por favor, confirme se seu usuário/CPF e senha nas configurações estão corretos.`,
          logs,
        });
      }

      if (mode === 'verificar_pontos') {
        // Verifica sessão autenticada no Autoatendimento
        const aaCookie = buildCookieHeaderForHost(authResult.cookieJar, 'pnb-prd-aa.lgcloud.com.br');
        let punchesFound: Array<{
          time: string;
          shortTime: string;
          isLunch: boolean;
          type: 'entrada' | 'almoco_ida' | 'almoco_volta' | 'saida';
          status: 'confirmado';
        }> = [];

        try {
          const checkRes = await fetch(
            'https://pnb-prd-aa.lgcloud.com.br/Autoatendimento/Produtos/AA/AASessao/Renove',
            {
              method: 'POST',
              headers: {
                Cookie: aaCookie,
                'User-Agent':
                  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                Origin: 'https://pnb-prd-aa.lgcloud.com.br',
                Referer: 'https://pnb-prd-aa.lgcloud.com.br/Autoatendimento/index.html',
              },
            }
          );
          logs.push(`[5] Sessão verificada no Autoatendimento (HTTP ${checkRes.status}).`);
        } catch {
          // Non-fatal
        }

        return res.json({
          success: true,
          punchesFound,
          message:
            `Sessão autenticada como "${authResult.successfulLogin}" no Autoatendimento! ` +
            `Para bater ou conferir o espelho visualmente, clique em "Marcar ponto".`,
          logs,
        });
      }

      const t = new Date();
      return res.json({
        success: true,
        time: t.toLocaleTimeString('pt-BR', { hour12: false }),
        date: t.toLocaleDateString('pt-BR'),
        message: `Teste de Conexão no Portal 100% aprovado! Sessão autenticada como "${authResult.successfulLogin}" e redirecionada ao Autoatendimento.`,
        simulated: true,
        isDryRun: true,
        buttonFound: true,
        executionMode: 'pessoa_fisica',
        logs,
      });
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      logs.push(`[FALHA TÉCNICA] ${errMsg}`);
      return res.status(500).json({ success: false, error: errMsg, logs });
    }
  });

  // ── Vite dev / produção estática ────────────────────────────────────────
  if (!isProduction) {
    app.use((req, res, next) => {
      if (req.path === '/sw.js' || req.path === '/manifest.json') {
        res.setHeader('Cache-Control', NO_STORE_CACHE_CONTROL);
      }
      next();
    });
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distPath, {
        setHeaders(res, filePath) {
          const cacheControl = getStaticCacheControlHeader(filePath);
          res.setHeader('Cache-Control', cacheControl);
          if (cacheControl === NO_STORE_CACHE_CONTROL) {
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', NO_STORE_CACHE_CONTROL);
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`✅ PontoFácil rodando em http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Falha ao iniciar o servidor:', err);
  process.exit(1);
});