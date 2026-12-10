import React, { useState, useEffect } from 'react';
import {
  Smartphone,
  Pin,
  PinOff,
  ExternalLink,
  RefreshCw,
  CheckCircle2,
  Clock,
  Fingerprint,
  PictureInPicture2,
  ShieldCheck,
  Bell,
  Layers,
  Info,
  Play,
  BellRing,
  Download,
  AppWindow,
  ChevronDown,
  ChevronUp,
  Copy,
  Check,
  Link2,
} from 'lucide-react';
import {
  PunchRecord,
  WorkScheduleConfig,
  buildWidgetPayload,
  formatTime,
} from '../utils/punch-rules';
import {
  MobileNotificationStatus,
  detectWidgetCapabilities,
  getExistingWebPushSubscription,
  ensureWebPushSubscription,
  sendServerBackgroundTestPush,
  getAndroidOverlayStatus,
  requestAndroidOverlayPermission,
} from '../utils/service-worker-client';
import {
  LiveOverlaySnapshot,
  OverlayReminderConfig,
} from '../utils/overlay-status';
import { CompanionAutoSyncStatus } from '../utils/companion-bridge';
import { formatCountdown } from '../utils/punch-rules';

interface MobileWidgetStudioProps {
  todayPunches: PunchRecord[];
  schedule: WorkScheduleConfig;
  currentDate: Date;
  privacyMode: boolean;
  widgetPinned: boolean;
  notificationPermission: MobileNotificationStatus;
  overlaySnapshot: LiveOverlaySnapshot;
  overlayConfig: OverlayReminderConfig;
  hourlyRemainingSeconds: number;
  activeThemeHex: string;
  activeThemeName: string;
  activeBackgroundLabel: string;
  companionCode: string;
  companionStatus: {
    syncing: boolean;
    connected?: boolean;
    notificationsDelegated?: boolean;
    eventSeq?: number;
    lastSyncEpoch?: number;
    lastAckEpoch?: number | null;
    lastDeviceLabel?: string | null;
    autoSyncStatus?: CompanionAutoSyncStatus;
    lastAutoSyncEpoch?: number | null;
    error?: string;
  };
  onRegenerateCompanionCode: () => void;
  onSyncCompanionNow: () => Promise<void>;
  onUpdateOverlayConfig: (patch: Partial<OverlayReminderConfig>) => void;
  onTriggerHourlyBankReminderNow: () => void;
  onTogglePinWidget: (pinned: boolean) => Promise<void>;
  onForceSyncWidget: () => Promise<void>;
  onOpenFloatingMiniWidget: () => void;
  onInitiatePunch: () => void;
}

type WidgetPreviewSize = 'medium' | 'compact' | 'lockscreen';

export const MobileWidgetStudio: React.FC<MobileWidgetStudioProps> = ({
  todayPunches,
  schedule,
  currentDate,
  privacyMode,
  widgetPinned,
  notificationPermission,
  overlaySnapshot,
  overlayConfig,
  hourlyRemainingSeconds,
  activeThemeHex,
  activeThemeName,
  activeBackgroundLabel,
  companionCode,
  companionStatus,
  onRegenerateCompanionCode,
  onSyncCompanionNow,
  onUpdateOverlayConfig,
  onTriggerHourlyBankReminderNow,
  onTogglePinWidget,
  onForceSyncWidget,
  onOpenFloatingMiniWidget,
  onInitiatePunch,
}) => {
  const [previewSize, setPreviewSize] = useState<WidgetPreviewSize>('medium');
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [pushReady, setPushReady] = useState(false);
  const [isPushBusy, setIsPushBusy] = useState(false);
  const [showAndroidGuide, setShowAndroidGuide] = useState(true);
  const [copiedCode, setCopiedCode] = useState(false);

  const payload = buildWidgetPayload(todayPunches, schedule, currentDate, privacyMode);
  const caps = detectWidgetCapabilities();
  const androidOverlay = getAndroidOverlayStatus();
  const liveClock = formatTime(currentDate);

  useEffect(() => {
    let mounted = true;
    getExistingWebPushSubscription().then((sub) => {
      if (mounted) setPushReady(Boolean(sub));
    });
    return () => {
      mounted = false;
    };
  }, [notificationPermission]);

  const handleEnableWebPush = async () => {
    setIsPushBusy(true);
    setSyncMessage(null);
    try {
      const res = await ensureWebPushSubscription(true);
      if (res.ok) {
        setPushReady(true);
        setSyncMessage(
          'Despertador Web Push em 2º plano ativado! O servidor agora envia pré-aviso (1 min antes) e alarme final mesmo com o app fechado.'
        );
      } else {
        setSyncMessage(res.error || 'Não foi possível ativar o Web Push neste navegador.');
      }
    } finally {
      setIsPushBusy(false);
    }
  };

  const handleTestBackgroundPush = async () => {
    setIsPushBusy(true);
    setSyncMessage(null);
    try {
      const res = await sendServerBackgroundTestPush(5);
      if (res.ok) {
        setPushReady(true);
        setSyncMessage(
          `Push agendado no servidor para daqui ${res.scheduledInSeconds ?? 5}s! Minimize ou feche o app agora para testar o alerta.`
        );
      } else {
        setSyncMessage(res.error || 'Falha ao agendar Push de teste.');
      }
    } finally {
      setIsPushBusy(false);
    }
  };

  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const androidDownloadUrl = `/api/android-wrapper/download?pairCode=${encodeURIComponent(
    companionCode
  )}${currentOrigin ? `&appUrl=${encodeURIComponent(currentOrigin)}` : ''}`;
  const companionDeepLink = `pontofacil://pair?code=${encodeURIComponent(companionCode)}${
    currentOrigin ? `&url=${encodeURIComponent(currentOrigin)}` : ''
  }`;

  const handleCopyCompanionCode = async () => {
    try {
      await navigator.clipboard.writeText(companionCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      setSyncMessage(`Código de vínculo: ${companionCode}`);
    }
  };

  const handleTogglePin = async () => {
    setIsSyncing(true);
    setSyncMessage(null);
    try {
      const next = !widgetPinned;
      await onTogglePinWidget(next);
      setSyncMessage(
        next
          ? 'Widget de marcações fixado! Confira na barra de notificações / tela bloqueada do seu celular.'
          : 'Widget desafixado da barra de notificações.'
      );
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSyncNow = async () => {
    setIsSyncing(true);
    setSyncMessage(null);
    try {
      await onForceSyncWidget();
      setSyncMessage(`Widget sincronizado às ${payload.updatedAt} com ${payload.punchCount} marcação(ões).`);
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <div className="w-full max-w-6xl space-y-6">
      {/* Header Banner */}
      <div className="pf-surface border pf-card-radius p-5 sm:p-7 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider pf-text-accent">
            <Smartphone className="w-4 h-4" />
            <span>Central de Widgets no Celular</span>
          </div>
          <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight mt-1">
            Suas Marcações de Hoje Direto na Tela
          </h2>
          <p className="text-xs sm:text-sm pf-text-muted mt-1 max-w-2xl leading-relaxed">
            Exiba suas batidas do dia na tela bloqueada/barra do celular, fixe em janela flutuante ou instale o app com atalhos de 1 toque e suporte nativo a Adaptive Cards.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={isSyncing}
            onClick={handleTogglePin}
            className={`inline-flex items-center gap-2 px-4 py-2.5 pf-control-radius text-xs font-extrabold transition cursor-pointer ${
              widgetPinned
                ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                : 'pf-btn-accent'
            }`}
          >
            {widgetPinned ? <PinOff className="w-4 h-4" /> : <Pin className="w-4 h-4" />}
            <span>
              {widgetPinned ? 'Widget Fixado (Desativar)' : 'Fixar Widget no Celular'}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenFloatingMiniWidget}
            className="inline-flex items-center gap-2 px-4 py-2.5 pf-control-radius pf-surface-muted border pf-border hover:opacity-90 text-xs font-bold transition cursor-pointer"
          >
            <PictureInPicture2 className="w-4 h-4 pf-text-accent" />
            <span>Widget Flutuante</span>
          </button>
        </div>
      </div>

      {syncMessage && (
        <div className="pf-bg-accent-soft border pf-border-accent pf-control-radius px-4 py-3 text-xs font-medium flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 pf-text-accent shrink-0" />
            <span>{syncMessage}</span>
          </span>
          <button
            type="button"
            onClick={() => setSyncMessage(null)}
            className="pf-text-muted hover:opacity-80 text-[11px] font-semibold cursor-pointer"
          >
            Ocultar
          </button>
        </div>
      )}

      {/* Status Sobreposto & Lembretes em Tempo Real */}
      <div className="pf-surface border pf-border-accent pf-card-radius p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider pf-text-accent">
                <Layers className="w-4 h-4" />
                <span>Status Sobreposto &amp; Lembretes em Tempo Real</span>
              </div>
              <span
                data-testid="companion-standby-badge"
                className={`text-[10px] font-mono font-bold px-2 py-0.5 pf-control-radius border ${
                  overlaySnapshot.hasFirstPunchToday
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                    : 'pf-surface-muted pf-text-muted pf-border'
                }`}
              >
                {overlaySnapshot.hasFirstPunchToday
                  ? 'Monitoramento Ativo'
                  : 'Standby · Aguardando 1ª marcação'}
              </span>
            </div>
            <p className="text-xs pf-text-muted mt-1">
              O App Companion aguarda a 1ª marcação do dia em standby; após bater o 1º ponto, exibe tempo restante da carga (recalculado após o almoço), sobreposição automática no almoço e banco de horas a cada 1h.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {/* Detalhado vs Simplificado Mode Switcher */}
            <div
              className="inline-flex p-1 pf-surface-muted border pf-border pf-control-radius"
              role="group"
              aria-label="Modo da sobreposição na tela"
            >
              <button
                type="button"
                data-testid="overlay-mode-detailed"
                onClick={() => onUpdateOverlayConfig({ overlayMode: 'detailed' })}
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition cursor-pointer ${
                  overlayConfig.overlayMode !== 'simplified'
                    ? 'pf-btn-accent'
                    : 'pf-text-muted hover:opacity-90'
                }`}
              >
                Detalhado
              </button>
              <button
                type="button"
                data-testid="overlay-mode-simplified"
                onClick={() => onUpdateOverlayConfig({ overlayMode: 'simplified' })}
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition cursor-pointer ${
                  overlayConfig.overlayMode === 'simplified'
                    ? 'pf-btn-accent'
                    : 'pf-text-muted hover:opacity-90'
                }`}
              >
                Simplificado
              </button>
            </div>

            <button
              type="button"
              onClick={onOpenFloatingMiniWidget}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 pf-btn-accent pf-control-radius text-xs font-extrabold cursor-pointer"
            >
              <PictureInPicture2 className="w-3.5 h-3.5" />
              <span>Sobrepor Agora</span>
            </button>
            <button
              type="button"
              onClick={onTriggerHourlyBankReminderNow}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 pf-surface-muted border pf-border pf-control-radius text-xs font-bold hover:opacity-90 cursor-pointer"
            >
              <BellRing className="w-3.5 h-3.5 pf-text-accent" />
              <span>Disparar Lembrete Agora</span>
            </button>
          </div>
        </div>

        {/* 3 Live Status Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="pf-surface-muted border pf-border pf-control-radius p-3.5 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider pf-text-muted">
                Carga Restante Hoje
              </span>
              <span className="text-[10px] font-mono font-bold pf-text-accent tabular-nums">
                {overlaySnapshot.workloadPercent}%
              </span>
            </div>
            <div
              data-testid="remaining-workload-readout"
              className={`text-sm font-extrabold font-mono tabular-nums ${
                overlaySnapshot.isWorkloadReached
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'pf-text-accent'
              }`}
            >
              {overlaySnapshot.remainingWorkFormatted}
            </div>
            <div className="text-[11px] pf-text-secondary leading-snug">
              {overlaySnapshot.workloadStatusText}
            </div>
          </div>

          <div className="pf-surface-muted border pf-border pf-control-radius p-3.5 space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider pf-text-muted">
              Volta do Almoço
            </div>
            <div className="text-sm font-extrabold font-mono tabular-nums">
              {overlaySnapshot.lunchTargetTimeShort}
            </div>
            <div className="text-[11px] pf-text-secondary leading-snug">
              {overlaySnapshot.lunchStatusText}
            </div>
          </div>

          <div className="pf-surface-muted border pf-border pf-control-radius p-3.5 space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider pf-text-muted">
              Banco de Horas (Tempo Real)
            </div>
            <div
              className={`text-sm font-extrabold font-mono tabular-nums ${
                overlaySnapshot.liveBankTotalMinutes >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-500'
              }`}
            >
              {overlaySnapshot.liveBankFormatted}
            </div>
            <div className="text-[11px] pf-text-secondary leading-snug">
              Hoje: {overlaySnapshot.todayDeltaFormatted}
              {overlayConfig.hourlyBankReminderEnabled && hourlyRemainingSeconds > 0
                ? ` · Próx lembrete em ${formatCountdown(hourlyRemainingSeconds)}`
                : ''}
            </div>
          </div>
        </div>

        {/* Toggles for Overlay + Alerts + Notification Delegation */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1">
          <label className="pf-surface-muted border pf-border pf-control-radius px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer text-xs">
            <span className="font-semibold">Sobreposição automática</span>
            <input
              type="checkbox"
              checked={overlayConfig.autoOpenOverlay}
              onChange={(e) => onUpdateOverlayConfig({ autoOpenOverlay: e.target.checked })}
              className="accent-[var(--pf-accent)] w-4 h-4 cursor-pointer"
            />
          </label>

          <label className="pf-surface-muted border pf-border pf-control-radius px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer text-xs">
            <span className="font-semibold">Aviso ao concluir carga diária</span>
            <input
              type="checkbox"
              checked={overlayConfig.workloadAlertEnabled}
              onChange={(e) => onUpdateOverlayConfig({ workloadAlertEnabled: e.target.checked })}
              className="accent-[var(--pf-accent)] w-4 h-4 cursor-pointer"
            />
          </label>

          <label className="pf-surface-muted border pf-border pf-control-radius px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer text-xs">
            <span className="font-semibold">Lembrete Banco de Horas (1h)</span>
            <input
              type="checkbox"
              checked={overlayConfig.hourlyBankReminderEnabled}
              onChange={(e) =>
                onUpdateOverlayConfig({ hourlyBankReminderEnabled: e.target.checked })
              }
              className="accent-[var(--pf-accent)] w-4 h-4 cursor-pointer"
            />
          </label>

          <label className="pf-surface-muted border pf-border pf-control-radius px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer text-xs">
            <span className="font-semibold">Silenciar web se Companion ativo</span>
            <input
              type="checkbox"
              data-testid="toggle-suppress-web-notifications"
              checked={overlayConfig.suppressWebWhenCompanionActive}
              onChange={(e) =>
                onUpdateOverlayConfig({ suppressWebWhenCompanionActive: e.target.checked })
              }
              className="accent-[var(--pf-accent)] w-4 h-4 cursor-pointer"
            />
          </label>
        </div>

        {/* Notification Delegation Status Strip */}
        <div className="pf-surface-muted border pf-border pf-control-radius px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="pf-text-secondary">
            <strong>Roteamento de Notificações:</strong>{' '}
            {companionStatus.notificationsDelegated
              ? 'Delegado ao App Companion Android (notificações do navegador silenciadas para evitar duplicidade).'
              : 'Notificações ativas neste navegador / Web Push (e espelhadas ao Companion quando conectado).'}
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono font-bold text-[10px] pf-text-accent">
            <span
              className="w-2.5 h-2.5 rounded-full border border-black/20"
              style={{ backgroundColor: activeThemeHex }}
            />
            <span>
              Tema Sync: {activeThemeName} · {activeBackgroundLabel}
            </span>
          </span>
        </div>
      </div>

      {/* Main 2-Column Bento: Interactive Phone Preview + Activation & Platform Guide */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Live Interactive Phone Mockup */}
        <div className="lg:col-span-5 pf-surface border pf-card-radius p-5 sm:p-6 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold">Prévia Real do Widget</h3>
              <p className="text-[11px] pf-text-muted">Atualizado em tempo real com seus dados</p>
            </div>
            <button
              type="button"
              onClick={handleSyncNow}
              disabled={isSyncing}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 pf-control-radius pf-surface-muted border pf-border text-[11px] font-bold pf-text-accent cursor-pointer hover:opacity-90"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>Atualizar</span>
            </button>
          </div>

          {/* Preview Size Selector */}
          <div className="grid grid-cols-3 gap-1.5 p-1 pf-surface-muted pf-control-radius border pf-border">
            {(
              [
                { id: 'medium', label: 'Card 4×2' },
                { id: 'compact', label: 'Compacto 2×1' },
                { id: 'lockscreen', label: 'Tela Bloqueada' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPreviewSize(opt.id)}
                className={`py-1.5 px-2 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  previewSize === opt.id ? 'pf-btn-accent' : 'pf-text-muted'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Realistic Phone Screen Frame */}
          <div className="mx-auto w-full max-w-[320px] rounded-[2rem] border-4 border-slate-800 dark:border-slate-700 bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950 p-4 text-white shadow-2xl space-y-4">
            {/* Phone Status Strip */}
            <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono px-1">
              <span>{liveClock.slice(0, 5)}</span>
              <span className="h-2.5 w-14 rounded-full bg-black/80 border border-white/10" />
              <span>5G · 94%</span>
            </div>

            {previewSize === 'lockscreen' && (
              <div className="text-center py-2 space-y-0.5">
                <div className="text-4xl font-extrabold font-mono tracking-tight tabular-nums">
                  {liveClock.slice(0, 5)}
                </div>
                <div className="text-[11px] text-slate-400 capitalize">{payload.dateStr}</div>
              </div>
            )}

            {/* Rendered Live Widget Card Inside Phone */}
            {previewSize === 'medium' && (
              <div
                className="rounded-2xl border p-4 space-y-3 shadow-lg"
                style={{
                  backgroundColor: 'rgba(20, 24, 34, 0.92)',
                  borderColor: 'var(--pf-accent-border)',
                }}
              >
                <div className="flex items-center justify-between">
                  <div>
                    <div
                      className="text-[9px] font-extrabold uppercase tracking-wider"
                      style={{ color: 'var(--pf-accent)' }}
                    >
                      PERNAMBUCANAS · PONTOFÁCIL
                    </div>
                    <div className="text-xs font-bold text-white mt-0.5">
                      Marcações de Hoje ({payload.punchCount})
                    </div>
                  </div>
                  <div
                    className="text-sm font-black font-mono tabular-nums px-2 py-1 rounded-lg"
                    style={{
                      backgroundColor: 'var(--pf-accent-soft)',
                      color: 'var(--pf-accent)',
                    }}
                  >
                    {payload.workedText}
                  </div>
                </div>

                {/* 4 Punch Slots inside widget */}
                <div className="grid grid-cols-4 gap-1.5">
                  {payload.slots.map((slot) => {
                    const shortLabel =
                      slot.label === 'Ida Almoço'
                        ? 'Almoço'
                        : slot.label === 'Volta Almoço'
                          ? 'Retorno'
                          : slot.label;
                    return (
                      <div
                        key={slot.label}
                        className="rounded-xl p-2 text-center border"
                        style={{
                          backgroundColor: slot.filled
                            ? 'rgba(255,255,255,0.06)'
                            : 'rgba(255,255,255,0.02)',
                          borderColor: slot.filled
                            ? 'var(--pf-accent-border)'
                            : 'rgba(255,255,255,0.08)',
                        }}
                      >
                        <div className="text-[8px] text-slate-400">{shortLabel}</div>
                        <div
                          className="text-[11px] font-mono font-extrabold mt-0.5 tabular-nums"
                          style={{ color: slot.filled ? '#ffffff' : '#64748b' }}
                        >
                          {slot.time}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between pt-1 text-[10px] text-slate-300">
                  <span>
                    Próx: <strong>{payload.nextPunchLabel}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={onInitiatePunch}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-black cursor-pointer"
                    style={{
                      backgroundColor: 'var(--pf-accent)',
                      color: 'var(--pf-accent-fg)',
                    }}
                  >
                    <Play className="w-2.5 h-2.5 fill-current" />
                    <span>Bater</span>
                  </button>
                </div>
              </div>
            )}

            {previewSize === 'compact' && (
              <div className="grid grid-cols-2 gap-2.5">
                <div
                  className="rounded-2xl border p-3 space-y-1.5"
                  style={{
                    backgroundColor: 'rgba(20, 24, 34, 0.92)',
                    borderColor: 'var(--pf-accent-border)',
                  }}
                >
                  <div
                    className="text-[9px] font-extrabold uppercase"
                    style={{ color: 'var(--pf-accent)' }}
                  >
                    Hoje ({payload.punchCount})
                  </div>
                  <div className="text-lg font-black font-mono tabular-nums text-white">
                    {payload.workedText}
                  </div>
                  <div className="text-[10px] text-slate-400 truncate">
                    Próx: {payload.nextPunchLabel}
                  </div>
                </div>

                <div
                  className="rounded-2xl border p-3 flex flex-col justify-between"
                  style={{
                    backgroundColor: 'rgba(20, 24, 34, 0.92)',
                    borderColor: 'rgba(255,255,255,0.1)',
                  }}
                >
                  <div className="text-[9px] text-slate-400 font-semibold">Últimas batidas</div>
                  <div className="text-xs font-mono font-bold text-white space-y-0.5 tabular-nums">
                    {payload.slots.filter((s) => s.filled).length > 0 ? (
                      payload.slots
                        .filter((s) => s.filled)
                        .slice(-2)
                        .map((s) => (
                          <div key={s.label}>
                            {s.label.split(' ')[0]}: {s.time}
                          </div>
                        ))
                    ) : (
                      <div className="text-slate-500">--:--</div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {previewSize === 'lockscreen' && (
              <div className="rounded-2xl bg-white/10 backdrop-blur-md border border-white/15 p-3.5 space-y-2 text-left">
                <div className="flex items-center justify-between text-[10px] text-slate-300">
                  <span className="font-bold flex items-center gap-1.5">
                    <Bell className="w-3 h-3" style={{ color: 'var(--pf-accent)' }} />
                    <span>PontoFácil · agora</span>
                  </span>
                  <span className="font-mono text-[9px] text-slate-400">Fixo</span>
                </div>
                <div className="text-xs font-extrabold text-white leading-snug">
                  {payload.notificationTitle}
                </div>
                <div className="text-[11px] text-slate-300 leading-snug">
                  {payload.notificationBody}
                </div>
                <div className="flex items-center gap-3 pt-1 text-[10px] font-bold" style={{ color: 'var(--pf-accent)' }}>
                  <span>▶️ Bater Ponto</span>
                  <span>🔄 Atualizar</span>
                </div>
              </div>
            )}

            {/* Simulated Android Dock Icons below widget */}
            {previewSize !== 'lockscreen' && (
              <div className="grid grid-cols-4 gap-3 pt-3 border-t border-white/10 text-center">
                {['PontoFácil', 'Portal LG', 'Agenda', 'Ajustes'].map((appLabel, idx) => (
                  <div key={appLabel} className="flex flex-col items-center gap-1">
                    <div
                      className="w-10 h-10 rounded-xl flex items-center justify-center border border-white/15"
                      style={{
                        backgroundColor: idx === 0 ? 'var(--pf-accent)' : 'rgba(255,255,255,0.08)',
                        color: idx === 0 ? 'var(--pf-accent-fg)' : '#cbd5e1',
                      }}
                    >
                      {idx === 0 ? (
                        <Fingerprint className="w-5 h-5" />
                      ) : idx === 1 ? (
                        <ExternalLink className="w-4 h-4" />
                      ) : idx === 2 ? (
                        <Clock className="w-4 h-4" />
                      ) : (
                        <Layers className="w-4 h-4" />
                      )}
                    </div>
                    <span className="text-[9px] text-slate-400">{appLabel}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Real Functional Activation Options & Honest Platform Behavior */}
        <div className="lg:col-span-7 space-y-4">
          {/* Option 1: Lockscreen & Notification Drawer Widget */}
          <div className="pf-surface border pf-card-radius p-5 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 pf-control-radius pf-bg-accent-soft pf-text-accent border pf-border-accent">
                  <Bell className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-bold">
                    1. Widget Permanente na Tela Bloqueada &amp; Barra (Android)
                  </h4>
                  <p className="text-xs pf-text-muted">
                    Funciona direto no Chrome do Android, Samsung Internet e Edge Mobile sem precisar instalar nada da Play Store.
                  </p>
                </div>
              </div>
              <span
                className={`text-[10px] font-mono font-bold px-2 py-0.5 pf-control-radius shrink-0 border ${
                  widgetPinned && notificationPermission === 'granted'
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                    : 'pf-surface-muted pf-text-muted pf-border'
                }`}
              >
                {widgetPinned && notificationPermission === 'granted' ? 'Ativo' : 'Desativado'}
              </span>
            </div>

            <p className="text-xs pf-text-secondary leading-relaxed">
              Toda vez que você registra, sincroniza ou apaga um ponto hoje, o Service Worker atualiza silenciosamente o cartão fixo com suas batidas exatas (<strong>{payload.punchCount} hoje</strong>) e botão rápido de <strong>Bater Ponto</strong>.
            </p>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={isSyncing}
                onClick={handleTogglePin}
                className={`px-4 py-2 pf-control-radius text-xs font-extrabold transition cursor-pointer ${
                  widgetPinned ? 'pf-surface-muted border pf-border' : 'pf-btn-accent'
                }`}
              >
                {widgetPinned ? 'Desafixar da Barra' : 'Ativar Widget na Barra Agora'}
              </button>
              <button
                type="button"
                disabled={isSyncing}
                onClick={handleSyncNow}
                className="px-3.5 py-2 pf-control-radius text-xs font-bold pf-surface-muted border pf-border hover:opacity-90 cursor-pointer"
              >
                Forçar Atualização
              </button>
            </div>
          </div>

          {/* Option 2: Real Web Push (Closed-App Background Wake-Up) */}
          <div className="pf-surface border pf-card-radius p-5 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 pf-control-radius pf-bg-accent-soft pf-text-accent border pf-border-accent">
                  <BellRing className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-bold">
                    2. Despertar com App Fechado (Web Push Real no Servidor)
                  </h4>
                  <p className="text-xs pf-text-muted">
                    Diferente de timers locais (que o Android pausa ao fechar o navegador), o servidor envia um Push de alta prioridade na hora exata do retorno.
                  </p>
                </div>
              </div>
              <span
                className={`text-[10px] font-mono font-bold px-2 py-0.5 pf-control-radius shrink-0 border ${
                  pushReady
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                    : 'pf-surface-muted pf-text-muted pf-border'
                }`}
              >
                {pushReady ? 'Push Ativo' : 'Não Inscrito'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={isPushBusy}
                onClick={handleEnableWebPush}
                className={`px-4 py-2 pf-control-radius text-xs font-extrabold transition cursor-pointer ${
                  pushReady ? 'pf-surface-muted border pf-border' : 'pf-btn-accent'
                }`}
              >
                {pushReady ? 'Sincronizar Inscrição Push' : 'Ativar Despertar com App Fechado'}
              </button>
              <button
                type="button"
                disabled={isPushBusy}
                onClick={handleTestBackgroundPush}
                className="px-3.5 py-2 pf-control-radius text-xs font-bold pf-bg-accent-soft pf-text-accent border pf-border-accent hover:opacity-90 cursor-pointer"
              >
                Testar Alerta com App Fechado (5s)
              </button>
            </div>
          </div>

          {/* Option 3: Pure Native Android Companion App (Notifications, Lunch Overlay & Home Widget) */}
          <div className="pf-surface border pf-card-radius p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 pf-control-radius pf-bg-accent-soft pf-text-accent border pf-border-accent">
                  <AppWindow className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-bold">
                    3. App Companion Android (Notificações, Sobreposição &amp; Widget)
                  </h4>
                  <p className="text-xs pf-text-muted">
                    Extensão nativa do App Web para Android: herda automaticamente seu tema e fundo animado configurados no Estúdio Visual, permanece em standby até a 1ª batida do dia, abre a sobreposição automática no almoço (Detalhado ou Simplificado), soma o tempo restante após o retorno e assume as notificações quando conectado.
                  </p>
                </div>
              </div>
              <span
                className={`text-[10px] font-mono font-bold px-2 py-0.5 pf-control-radius shrink-0 border ${
                  companionStatus.connected || companionStatus.lastAckEpoch
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                    : 'pf-bg-accent-soft pf-text-accent border pf-border-accent'
                }`}
              >
                {companionStatus.connected
                  ? `Online · ${companionStatus.lastDeviceLabel || 'Android'}`
                  : companionStatus.lastAckEpoch
                    ? `Vinculado · ${companionStatus.lastDeviceLabel || 'Android'}`
                    : companionStatus.eventSeq
                      ? `Pronto · Seq #${companionStatus.eventSeq}`
                      : 'Companion Nativo'}
              </span>
            </div>

            {androidOverlay.isNativeWrapper ? (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs font-medium pf-text-secondary">
                  Permissão &ldquo;Exibir sobre outros apps&rdquo;:{' '}
                  <strong>{androidOverlay.hasOverlayPermission ? 'Concedida' : 'Pendente'}</strong>
                </span>
                {!androidOverlay.hasOverlayPermission && (
                  <button
                    type="button"
                    onClick={() => requestAndroidOverlayPermission()}
                    className="px-3.5 py-2 pf-btn-accent pf-control-radius text-xs font-extrabold cursor-pointer"
                  >
                    Liberar Sobreposição no Android
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {/* Pairing Code Box */}
                <div className="pf-surface-muted pf-control-radius border pf-border p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="shrink-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider pf-text-muted whitespace-nowrap">
                      Vínculo Web ↔ Companion
                    </div>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span
                        data-testid="companion-pair-code"
                        className="font-mono text-lg font-black tracking-wider pf-text-accent"
                      >
                        {companionCode}
                      </span>
                      {companionStatus.lastAckEpoch && (
                        <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold">
                          • Celular conectado
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleCopyCompanionCode}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 pf-surface border pf-border pf-control-radius text-xs font-bold hover:opacity-90 cursor-pointer"
                    >
                      {copiedCode ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedCode ? 'Copiado!' : 'Copiar'}</span>
                    </button>
                    <a
                      href={companionDeepLink}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 pf-bg-accent-soft pf-text-accent border pf-border-accent pf-control-radius text-xs font-bold hover:opacity-90 cursor-pointer"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>Vincular App</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => void onSyncCompanionNow()}
                      disabled={companionStatus.syncing}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 pf-surface border pf-border pf-control-radius text-xs font-bold hover:opacity-90 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${companionStatus.syncing ? 'animate-spin' : ''}`}
                      />
                      <span>Sincronizar</span>
                    </button>
                    <button
                      type="button"
                      onClick={onRegenerateCompanionCode}
                      className="px-2 py-1.5 pf-text-muted hover:pf-text-accent text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Novo código
                    </button>
                  </div>
                </div>

                {/* Live 1-minute auto-sync lifecycle status */}
                <div
                  data-testid="companion-autosync-status"
                  className="pf-surface-muted pf-control-radius border pf-border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        companionStatus.autoSyncStatus === 'active_1m'
                          ? 'bg-emerald-400 animate-pulse'
                          : companionStatus.autoSyncStatus === 'stopped_after_exit'
                            ? 'bg-amber-400'
                            : 'bg-slate-400'
                      }`}
                    />
                    <span className="font-semibold pf-text-secondary leading-snug">
                      {companionStatus.autoSyncStatus === 'active_1m'
                        ? 'Auto-sync 1 min ATIVO (continua com App Web fechado)'
                        : companionStatus.autoSyncStatus === 'stopped_after_exit'
                          ? 'Auto-sync pausado após saída · Retorna amanhã na 1ª batida'
                          : 'Auto-sync 1 min em espera · Inicia na 1ª batida do dia'}
                    </span>
                  </div>
                  {(companionStatus.lastAutoSyncEpoch || companionStatus.lastSyncEpoch) && (
                    <span className="text-[10px] font-mono pf-text-muted shrink-0">
                      Último envio:{' '}
                      {new Date(
                        companionStatus.lastAutoSyncEpoch || companionStatus.lastSyncEpoch!
                      ).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  )}
                </div>

                <p className="text-xs pf-text-secondary leading-relaxed">
                  <strong>Sobre o APK pronto no .zip:</strong> este servidor web não possui o SDK do Android/Java instalado para assinar um <code className="pf-text-accent">.apk</code> binário diretamente na hora. Porém o <code className="pf-text-accent">PontoFacilAndroid.zip</code> já vem com o código de vínculo <code className="pf-text-accent">{companionCode}</code> gravado e um compilador grátis na nuvem (GitHub Actions) para você baixar o <code className="pf-text-accent">app-debug.apk</code> direto pelo celular, sem precisar usar o Android Studio no PC.
                </p>

                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={androidDownloadUrl}
                    download="PontoFacilAndroid.zip"
                    className="inline-flex items-center gap-2 px-4 py-2 pf-btn-accent pf-control-radius text-xs font-extrabold transition cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Baixar App Companion (.zip)</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => setShowAndroidGuide((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 pf-surface-muted border pf-border pf-control-radius text-xs font-bold hover:opacity-90 cursor-pointer"
                  >
                    <span>Como gerar o .apk sem Android Studio</span>
                    {showAndroidGuide ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>

                {showAndroidGuide && (
                  <div className="pf-surface-muted pf-control-radius border pf-border p-3.5 space-y-2.5 text-[11px] pf-text-secondary leading-relaxed">
                    <div className="font-bold pf-text-accent">
                      Não tente instalar o .zip direto no celular — gere o .apk grátis assim:
                    </div>
                    <div>
                      <strong>Pelo celular (sem PC / sem Android Studio, via GitHub):</strong>
                      <ol className="list-decimal list-inside space-y-0.5 mt-1">
                        <li>Extraia o <code className="pf-text-accent">PontoFacilAndroid.zip</code>.</li>
                        <li>
                          Crie um repositório grátis no <strong>github.com</strong> e envie os arquivos da pasta{' '}
                          <code className="pf-text-accent">PontoFacilAndroid</code> (incluindo <code className="pf-text-accent">.github</code>).
                        </li>
                        <li>
                          Abra a aba <strong>Actions &gt; Gerar APK PontoFacil Companion &gt; Run workflow</strong> e baixe o{' '}
                          <strong>PontoFacil-Companion-APK</strong> (<code className="pf-text-accent">app-debug.apk</code>) pronto para instalar.
                        </li>
                      </ol>
                    </div>
                    <div>
                      <strong>Pelo computador (Android Studio):</strong>
                      <ol className="list-decimal list-inside space-y-0.5 mt-1">
                        <li>
                          Extraia o <code className="pf-text-accent">.zip</code> e abra a pasta no <strong>Android Studio</strong> (<em>File &gt; Open</em>).
                        </li>
                        <li>
                          Clique em <strong>Build &gt; Build Bundle(s) / APK(s) &gt; Build APK(s)</strong>, envie o{' '}
                          <code className="pf-text-accent">app-debug.apk</code> para o celular e toque para instalar.
                        </li>
                      </ol>
                    </div>
                    <div className="pt-1 border-t pf-border text-[10px] pf-text-muted">
                      Após instalar: libere &ldquo;Exibir sobre outros apps&rdquo;, adicione o Widget na tela inicial e toque em <strong>Vincular App</strong> acima. Toda batida no App Web abrirá o alerta/sobreposição de almoço e, ao zerar, o celular abrirá o App Web direto na tela de bater ponto.
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Option 4: Floating Picture-in-Picture / Mini-Widget */}
          <div className="pf-surface border pf-card-radius p-5 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 pf-control-radius pf-bg-accent-soft pf-text-accent border pf-border-accent">
                  <PictureInPicture2 className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-bold">
                    4. Widget Flutuante Sempre Visível (Mini-Janela)
                  </h4>
                  <p className="text-xs pf-text-muted">
                    Abre um mini-card compacto com relógio ao vivo, batidas de hoje e botão rápido.
                  </p>
                </div>
              </div>
              <span className="text-[10px] font-mono font-bold px-2 py-0.5 pf-control-radius pf-bg-accent-soft pf-text-accent border pf-border-accent">
                {caps.hasDocumentPiP ? 'PiP Nativo' : 'Mini-Card In-App'}
              </span>
            </div>

            <button
              type="button"
              onClick={onOpenFloatingMiniWidget}
              className="px-4 py-2 pf-btn-accent pf-control-radius text-xs font-extrabold cursor-pointer transition"
            >
              Abrir Widget Flutuante Agora
            </button>
          </div>

          {/* Option 5: Home Screen Icons, Shortcuts & Microsoft Edge Native PWA Widget */}
          <div className="pf-surface border pf-card-radius p-5 space-y-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2 pf-control-radius pf-bg-accent-soft pf-text-accent border pf-border-accent">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div>
                <h4 className="text-sm font-bold">
                  5. Atalhos na Tela Inicial &amp; Widget PWA (Manifest + Adaptive Card)
                </h4>
                <p className="text-xs pf-text-muted">
                  Como colocar direto na área de trabalho do celular com transparência técnica:
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="pf-surface-muted pf-control-radius border pf-border p-3.5 space-y-1.5">
                <div className="font-bold pf-text-accent">Android (Chrome / Edge)</div>
                <ol className="list-decimal list-inside space-y-1 pf-text-secondary text-[11px] leading-relaxed">
                  <li>
                    Instale clicando em <strong>Instalar no Celular</strong> ou menu <strong>⋮ &gt; Instalar app</strong>.
                  </li>
                  <li>
                    Segure o ícone do <strong>PontoFácil</strong> na tela para abrir o atalho rápido <strong>Bater Ponto Agora</strong>.
                  </li>
                  <li>
                    No <strong>Microsoft Edge</strong>, adicione o widget nativo <strong>Marcações de Hoje</strong> pelo painel de widgets.
                  </li>
                </ol>
              </div>

              <div className="pf-surface-muted pf-control-radius border pf-border p-3.5 space-y-1.5">
                <div className="font-bold pf-text-accent">iPhone / iPad (iOS Safari)</div>
                <ol className="list-decimal list-inside space-y-1 pf-text-secondary text-[11px] leading-relaxed">
                  <li>
                    No Safari, toque em <strong>Compartilhar</strong> &gt; <strong>Adicionar à Tela de Início</strong>.
                  </li>
                  <li>
                    Limitação do iOS: o Safari não permite widgets Web na Tela Inicial, apenas ícone PWA + notificações no app instalado.
                  </li>
                </ol>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-1 text-[11px] pf-text-muted">
              <Info className="w-3.5 h-3.5 pf-text-accent shrink-0" />
              <span>
                Status do dispositivo: Service Worker {caps.hasServiceWorker ? 'pronto' : 'indisponível'} · Notificações{' '}
                {notificationPermission === 'granted'
                  ? 'ativadas'
                  : notificationPermission === 'denied'
                    ? 'bloqueadas'
                    : notificationPermission === 'default'
                      ? 'aguardando permissão'
                      : 'indisponíveis'}{' '}
                · Modo {caps.isStandalonePWA ? 'App Instalado' : 'Navegador'}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
