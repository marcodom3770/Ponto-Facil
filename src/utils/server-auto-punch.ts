import crypto from 'node:crypto';
import type { PushSubscriptionJSON } from './web-push-server';
import type { ScheduledPunchMode, ScheduledPunchRecurrence, ServerAutoPunchExecution } from './auto-scheduler';

export interface ServerAutoPunchJobRecord {
  jobId: string;
  kind: 'scheduled' | 'lunch_return';
  targetTime: string; // HH:MM
  targetEpoch: number;
  recurrence: ScheduledPunchRecurrence;
  mode: ScheduledPunchMode;
  enabled: boolean;
  label?: string;
  timeZone: string;
  timezoneOffsetMinutes: number;
  encryptedUsuario: string;
  encryptedSenha: string;
  userKey: string; // masked/hashed identifier (never exposed raw)
  subscription?: PushSubscriptionJSON;
  claimedByClientAt?: number;
  completedAt?: number;
  lastRunDateRaw?: string;
}

export interface PersistedAutoPunchStore {
  jobs: ServerAutoPunchJobRecord[];
  executions: ServerAutoPunchExecution[];
}

export function deriveStorageKey(secretMaterial: string): Buffer {
  return crypto.createHash('sha256').update(`pontofacil-auto-punch:${secretMaterial}`).digest();
}

export function encryptCredentialField(plaintext: string, key: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}

export function decryptCredentialField(payload: string, key: Buffer): string {
  const parts = payload.split('.');
  if (parts.length !== 3) {
    throw new Error('Credencial criptografada inválida.');
  }
  const [ivB64, tagB64, dataB64] = parts;
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]);
  return plain.toString('utf8');
}

export function createUserKeyHash(usuario: string): string {
  const clean = usuario.trim().replace(/\D/g, '') || usuario.trim().toLowerCase();
  return crypto.createHash('sha256').update(clean).digest('hex').slice(0, 16);
}

export function isAllowedNorberApiUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host.endsWith('.lgcloud.com.br') ||
      host.endsWith('.lg.com.br') ||
      host.endsWith('.norber.com.br') ||
      host.endsWith('.pernambucanas.com.br')
    );
  } catch {
    return false;
  }
}

export function formatLocalDateParts(
  date: Date,
  timeZone = 'America/Sao_Paulo',
  timezoneOffsetMinutes = 180
): {
  localTimeStr: string;
  localShortTime: string;
  localDateStr: string;
  localRawDate: string;
} {
  try {
    const timeParts = new Intl.DateTimeFormat('pt-BR', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const getT = (type: string) => timeParts.find((p) => p.type === type)?.value || '00';
    const hh = getT('hour') === '24' ? '00' : getT('hour');
    const mm = getT('minute');
    const ss = getT('second');

    const dateParts = new Intl.DateTimeFormat('pt-BR', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const getD = (type: string) => dateParts.find((p) => p.type === type)?.value || '01';
    const yyyy = getD('year');
    const mo = getD('month');
    const dd = getD('day');

    const formattedLong = new Intl.DateTimeFormat('pt-BR', {
      timeZone,
      weekday: 'short',
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    }).format(date);

    const matchLong = formattedLong.match(/^([a-zçãéíóúâêô]+)\.?,?\s*(.+)$/i);
    const localDateStr = matchLong
      ? `${matchLong[2]} - ${matchLong[1].slice(0, 3)}`
      : formattedLong;

    return {
      localTimeStr: `${hh}:${mm}:${ss}`,
      localShortTime: `${hh}:${mm}`,
      localDateStr,
      localRawDate: `${yyyy}-${mo}-${dd}`,
    };
  } catch {
    // Fallback using fixed offset minutes (JS getTimezoneOffset convention: UTC - local)
    const shifted = new Date(date.getTime() - timezoneOffsetMinutes * 60_000);
    const pad = (n: number) => String(n).padStart(2, '0');
    const hh = pad(shifted.getUTCHours());
    const mm = pad(shifted.getUTCMinutes());
    const ss = pad(shifted.getUTCSeconds());
    const yyyy = shifted.getUTCFullYear();
    const mo = pad(shifted.getUTCMonth() + 1);
    const dd = pad(shifted.getUTCDate());
    return {
      localTimeStr: `${hh}:${mm}:${ss}`,
      localShortTime: `${hh}:${mm}`,
      localDateStr: `${dd}/${mo}/${yyyy}`,
      localRawDate: `${yyyy}-${mo}-${dd}`,
    };
  }
}

export function extractHHMMFromMarcacoes(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const found: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const isoM = item.match(/T([01]\d|2[0-3]):([0-5]\d)/);
    const hmM = isoM
      ? [isoM[0], isoM[1], isoM[2]]
      : item.match(/\b([01]\d|2[0-3]):([0-5]\d)\b/);
    if (hmM) {
      const hhmm = `${hmM[1]}:${hmM[2]}`;
      if (!found.includes(hhmm)) found.push(hhmm);
    }
  }
  return found.sort();
}

export interface PortalAuthCookieResult {
  authenticated: boolean;
  error?: string;
  cookieJar: Map<string, { name: string; value: string; domain: string; path: string }>;
  successfulLogin: string;
  logs: string[];
}

export async function executeServerPortalPunch(params: {
  usuario: string;
  senha: string;
  mode: ScheduledPunchMode;
  authenticateFn: (usuario: string, senha: string) => Promise<PortalAuthCookieResult>;
  buildCookieHeaderFn: (
    jar: Map<string, { name: string; value: string; domain: string; path: string }>,
    host: string
  ) => string;
}): Promise<{
  success: boolean;
  error?: string;
  portalPunches?: string[];
  logs: string[];
}> {
  const { usuario, senha, mode, authenticateFn, buildCookieHeaderFn } = params;

  if (mode === 'simulado') {
    await new Promise((r) => setTimeout(r, 350));
    return {
      success: true,
      portalPunches: [],
      logs: ['[Nuvem/Simulado] Batida automática simulada registrada no servidor.'],
    };
  }

  const logs: string[] = [];
  const auth = await authenticateFn(usuario, senha);
  logs.push(...auth.logs);

  if (!auth.authenticated) {
    return {
      success: false,
      error: auth.error || 'Login ou senha rejeitados pelo portal da Pernambucanas.',
      logs,
    };
  }

  const aaCookie = buildCookieHeaderFn(auth.cookieJar, 'pnb-prd-aa.lgcloud.com.br');
  const commonHeaders: Record<string, string> = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    Accept: 'application/json, text/plain, */*',
    Origin: 'https://pnb-prd-aa.lgcloud.com.br',
    Referer: 'https://pnb-prd-aa.lgcloud.com.br/Autoatendimento/index.html',
    ...(aaCookie ? { Cookie: aaCookie } : {}),
  };

  try {
    // 1. Fetch portal bootstrap config to retrieve employee contratos (empresa, matricula)
    const portalRes = await fetch('https://pnb-prd-aa.lgcloud.com.br/Api.Autoatendimento/portal', {
      headers: commonHeaders,
    });
    if (!portalRes.ok) {
      return {
        success: false,
        error: `Falha ao obter contrato do colaborador no Autoatendimento (HTTP ${portalRes.status}).`,
        logs,
      };
    }

    const portalData = (await portalRes.json()) as {
      usuario?: {
        contratos?: Array<{ empresa?: string | number; matricula?: string | number }>;
      };
    };
    const contratos = portalData?.usuario?.contratos;
    const contrato = Array.isArray(contratos) && contratos.length > 0 ? contratos[0] : null;
    if (!contrato?.empresa || !contrato?.matricula) {
      return {
        success: false,
        error: 'Não foi possível identificar empresa e matrícula do colaborador no portal.',
        logs,
      };
    }

    const empresa = String(contrato.empresa);
    const matricula = String(contrato.matricula);
    logs.push(`[API] Contrato ativo identificado: empresa=${empresa}, matricula=${matricula}`);

    // 2. Request Norber SSO integration token
    const ssoRes = await fetch(
      `https://pnb-prd-aa.lgcloud.com.br/Api.Autoatendimento/integracao/norber?identificador=${encodeURIComponent(
        `${empresa}-${matricula}`
      )}`,
      { headers: commonHeaders }
    );
    if (!ssoRes.ok) {
      return {
        success: false,
        error: `Falha ao solicitar token SSO do módulo de Ponto (HTTP ${ssoRes.status}).`,
        logs,
      };
    }

    const ssoData = (await ssoRes.json()) as {
      token?: string;
      urlBase?: string;
      urlValidation?: string;
    };
    if (!ssoData?.token || !ssoData?.urlBase) {
      return {
        success: false,
        error: 'O portal não retornou token de integração do relógio de ponto.',
        logs,
      };
    }

    if (!isAllowedNorberApiUrl(ssoData.urlBase)) {
      return {
        success: false,
        error: 'URL de integração de ponto fora do domínio oficial LG/Norber.',
        logs,
      };
    }

    const norberBase = ssoData.urlBase.replace(/\/+$/, '');
    const norberAuthRes = await fetch(
      `${norberBase}/api/autenticacao/autenticarautoatendimento`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${ssoData.token}`,
          Origin: 'https://pnb-prd-aa.lgcloud.com.br',
          Referer: 'https://pnb-prd-aa.lgcloud.com.br/',
        },
        body: JSON.stringify({ urlValidation: ssoData.urlValidation || '' }),
      }
    );

    if (!norberAuthRes.ok) {
      return {
        success: false,
        error: `Falha na autenticação do servidor de ponto Norber (HTTP ${norberAuthRes.status}).`,
        logs,
      };
    }

    const norberAuthData = (await norberAuthRes.json()) as { Token?: string; token?: string };
    const norberToken = norberAuthData?.Token || norberAuthData?.token;
    if (!norberToken) {
      return {
        success: false,
        error: 'Token da API de marcação de ponto não retornado pelo servidor.',
        logs,
      };
    }

    // 3. Check configuration (IsentoDePonto + server HoraAtual)
    const cfgRes = await fetch(`${norberBase}/api/marcacao/RetornarConfiguracaoParaMarcacao`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        token: norberToken,
        Origin: 'https://pnb-prd-aa.lgcloud.com.br',
        Referer: 'https://pnb-prd-aa.lgcloud.com.br/',
      },
      body: JSON.stringify({ matricula, empresa }),
    });

    let marcacaoIso = new Date().toISOString();
    if (cfgRes.ok) {
      const cfgData = (await cfgRes.json()) as {
        HoraAtual?: string;
        IsentoDePonto?: boolean;
        isentoDePonto?: boolean;
      };
      if (cfgData?.IsentoDePonto || cfgData?.isentoDePonto) {
        return {
          success: false,
          error: 'Usuário configurado como isento de marcação de ponto no portal.',
          logs,
        };
      }
      if (cfgData?.HoraAtual) {
        marcacaoIso = cfgData.HoraAtual;
      }
    }

    // 4. Execute the official online punch (/api/marcacao/Marcar)
    const marcarRes = await fetch(`${norberBase}/api/marcacao/Marcar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        token: norberToken,
        Origin: 'https://pnb-prd-aa.lgcloud.com.br',
        Referer: 'https://pnb-prd-aa.lgcloud.com.br/',
      },
      body: JSON.stringify({ matricula, empresa, marcacao: marcacaoIso }),
    });

    if (!marcarRes.ok) {
      return {
        success: false,
        error: `Erro HTTP ${marcarRes.status} ao enviar marcação para o portal.`,
        logs,
      };
    }

    const marcarData = (await marcarRes.json()) as {
      Sucesso?: boolean;
      sucesso?: boolean;
      Error?: string;
      error?: string;
      MarcacoesDoDia?: unknown;
      marcacoesDoDia?: unknown;
    };

    const ok = Boolean(marcarData?.Sucesso === true || marcarData?.sucesso === true);
    const portalPunches = extractHHMMFromMarcacoes(
      marcarData?.MarcacoesDoDia ?? marcarData?.marcacoesDoDia
    );

    if (!ok) {
      return {
        success: false,
        error: marcarData?.Error || marcarData?.error || 'O portal não confirmou o registro do ponto.',
        portalPunches,
        logs,
      };
    }

    logs.push(`[API] ✓ Ponto batido com sucesso! Marcações do dia: ${portalPunches.join(', ')}`);
    return {
      success: true,
      portalPunches,
      logs,
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
      logs,
    };
  }
}

export function decodeHtmlEntities(input: string): string {
  if (!input) return '';
  return input
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&aacute;/gi, 'á')
    .replace(/&eacute;/gi, 'é')
    .replace(/&iacute;/gi, 'í')
    .replace(/&oacute;/gi, 'ó')
    .replace(/&uacute;/gi, 'ú')
    .replace(/&atilde;/gi, 'ã')
    .replace(/&otilde;/gi, 'õ')
    .replace(/&ccedil;/gi, 'ç')
    .replace(/&ecirc;/gi, 'ê')
    .replace(/&ocirc;/gi, 'ô')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function extractInputFieldValue(html: string, fieldName: string): string {
  if (!html || !fieldName) return '';
  const escaped = escapeRegExp(fieldName);
  const tagRegex = new RegExp(
    `<input\\b[^>]*\\bname\\s*=\\s*(?:"${escaped}"|'${escaped}')[^>]*>`,
    'i'
  );
  const tagMatch = html.match(tagRegex);
  if (!tagMatch) return '';
  const valMatch = tagMatch[0].match(/\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  if (!valMatch) return '';
  return decodeHtmlEntities(valMatch[1] ?? valMatch[2] ?? '');
}

export interface AspNetHiddenFields {
  viewState: string;
  viewStateGenerator: string;
  viewStateEncrypted: string;
  eventValidation: string;
}

export function extractAspNetHiddenFields(html: string): AspNetHiddenFields {
  return {
    viewState: extractInputFieldValue(html, '__VIEWSTATE'),
    viewStateGenerator: extractInputFieldValue(html, '__VIEWSTATEGENERATOR'),
    viewStateEncrypted: extractInputFieldValue(html, '__VIEWSTATEENCRYPTED'),
    eventValidation: extractInputFieldValue(html, '__EVENTVALIDATION'),
  };
}

export function getPortalLoginCandidates(usuario: string): string[] {
  const cleanUser = usuario.trim();
  if (!cleanUser) return [];
  const digitsOnly = cleanUser.replace(/\D/g, '');
  const candidates = [cleanUser];
  if (digitsOnly.length === 11 && digitsOnly !== cleanUser) {
    candidates.push(digitsOnly);
  }
  return candidates;
}

/**
 * Builds the exact ASP.NET POST payload expected by LG Cloud principal2.aspx.
 * Critically, LG's WebResource.axd Submit() copies txtLoginT -> txtLoginV and
 * txtSenhaT -> txtSenhaV before posting; omitting the *V hidden fields causes
 * the portal to reject valid credentials with "Login e/ou senha inválidos".
 */
export function buildPortalLoginFormBody(
  fields: AspNetHiddenFields,
  login: string,
  senha: string
): URLSearchParams {
  const params = new URLSearchParams();
  params.append('__LASTFOCUS', '');
  params.append('__EVENTTARGET', 'ctl00$ContentPlaceHolder$btnEntrar');
  params.append('__EVENTARGUMENT', '');
  params.append('__VIEWSTATE', fields.viewState);
  params.append('__VIEWSTATEGENERATOR', fields.viewStateGenerator);
  params.append('__VIEWSTATEENCRYPTED', fields.viewStateEncrypted);
  params.append('__EVENTVALIDATION', fields.eventValidation);
  params.append('ctl00$cboIdioma', 'Português');
  params.append(
    'ctl00_cboIdioma_ClientState',
    '{"logEntries":[],"value":"pt-BR","text":"Português","enabled":true}'
  );
  params.append('ctl00$ContentPlaceHolder$txtLoginT', login);
  params.append('ctl00$ContentPlaceHolder$txtLoginV', login);
  params.append('ctl00$ContentPlaceHolder$txtSenhaT', senha);
  params.append('ctl00$ContentPlaceHolder$txtSenhaV', senha);
  return params;
}

export function extractHtmlRedirectUrl(html: string, baseUrl: string): string | null {
  if (!html) return null;
  const metaMatch = html.match(
    /<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]+content\s*=\s*["'][^"']*url\s*=\s*([^"'\s>]+)/i
  );
  const jsLocMatch = html.match(
    /(?:window\.location(?:\.href)?|location\.href)\s*=\s*["']([^"']+)["']/i
  );
  const jsMethodMatch = html.match(
    /(?:window\.)?location\.(?:replace|assign)\(\s*["']([^"']+)["']\s*\)/i
  );
  const candidate = metaMatch?.[1] || jsLocMatch?.[1] || jsMethodMatch?.[1];
  if (!candidate) return null;
  try {
    return new URL(decodeHtmlEntities(candidate), baseUrl).toString();
  } catch {
    return null;
  }
}

export function detectPortalLoginFailure(params: {
  html: string;
  status: number;
  locationHeader: string;
  baseUrl: string;
}): { failed: boolean; message?: string; htmlRedirectUrl?: string | null } {
  const { html, status, locationHeader, baseUrl } = params;

  const alertaMatch = html.match(/<[^>]*class="[^"]*msgAlerta[^"]*"[^>]*>([\s\S]*?)<\//i);
  const textErrorMatch = html.match(/(Login e\/ou senha[^.<]+)/i);

  if (alertaMatch || textErrorMatch) {
    const rawMsg = alertaMatch
      ? decodeHtmlEntities(alertaMatch[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim())
      : textErrorMatch
        ? textErrorMatch[1].trim()
        : 'Login e/ou senha inválidos. Informe-os novamente.';
    return { failed: true, message: rawMsg || 'Login e/ou senha inválidos. Informe-os novamente.' };
  }

  if (status >= 300 && status < 400 && locationHeader) {
    return { failed: false };
  }

  const htmlRedirectUrl = extractHtmlRedirectUrl(html, baseUrl);
  if (htmlRedirectUrl) {
    return { failed: false, htmlRedirectUrl };
  }

  // If the server returned 200 OK with the login form still on screen and no redirect,
  // login did NOT succeed.
  if (
    status >= 200 &&
    status < 300 &&
    !locationHeader &&
    /ContentPlaceHolder_txtLoginT|ContentPlaceHolder_btnEntrar/i.test(html)
  ) {
    const lblMatch = html.match(
      /id=["']ContentPlaceHolder_(?:lblMensagem|mensagens)["'][^>]*>([\s\S]*?)<\/(?:span|div)>/i
    );
    const lblText = lblMatch
      ? decodeHtmlEntities(lblMatch[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim())
      : '';
    return {
      failed: true,
      message: lblText || 'O portal manteve a tela de login. Verifique usuário e senha.',
    };
  }

  return { failed: false };
}

