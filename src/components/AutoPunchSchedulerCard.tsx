import React, { useState } from 'react';
import {
  CalendarClock,
  Cloud,
  CloudOff,
  Plus,
  Trash2,
  Power,
  RefreshCw,
  Utensils,
  WifiOff,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Repeat,
} from 'lucide-react';
import {
  AutoPunchConfig,
  formatScheduleCountdown,
  isValidHHMM,
  ScheduledPunchJob,
  ScheduledPunchMode,
  ScheduledPunchRecurrence,
} from '../utils/auto-scheduler';

interface AutoPunchSchedulerCardProps {
  config: AutoPunchConfig;
  currentDate: Date;
  isConfigured: boolean;
  isOnline: boolean;
  lunchActive: boolean;
  expectedLunchEndStr: string;
  cloudSyncInfo: {
    activeCount: number;
    backendAvailable: boolean | null;
    syncedAt?: string;
    syncing: boolean;
    error?: string;
  };
  onAddSchedule: (input: {
    targetTime: string;
    recurrence: ScheduledPunchRecurrence;
    punchMode: ScheduledPunchMode;
    label?: string;
  }) => void;
  onToggleSchedule: (jobId: string) => void;
  onDeleteSchedule: (jobId: string) => void;
  onToggleAutoLunchReturn: (enabled: boolean) => void;
  onChangeAutoLunchMode: (mode: ScheduledPunchMode) => void;
  onUpdateCloudServerUrl?: (rawUrl: string) => void;
  onSyncCloudNow: () => void;
}

const PRESET_SLOTS = ['Entrada', 'Saída Almoço', 'Volta Almoço', 'Saída'];

export const AutoPunchSchedulerCard: React.FC<AutoPunchSchedulerCardProps> = ({
  config,
  currentDate,
  isConfigured,
  isOnline,
  lunchActive,
  expectedLunchEndStr,
  cloudSyncInfo,
  onAddSchedule,
  onToggleSchedule,
  onDeleteSchedule,
  onToggleAutoLunchReturn,
  onChangeAutoLunchMode,
  onUpdateCloudServerUrl,
  onSyncCloudNow,
}) => {
  const [targetTime, setTargetTime] = useState<string>(() => {
    const next = new Date(currentDate.getTime() + 5 * 60 * 1000);
    return `${String(next.getHours()).padStart(2, '0')}:${String(next.getMinutes()).padStart(2, '0')}`;
  });
  const [recurrence, setRecurrence] = useState<ScheduledPunchRecurrence>('once');
  const [punchMode, setPunchMode] = useState<ScheduledPunchMode>('real');
  const [label, setLabel] = useState<string>('Entrada');
  const [formError, setFormError] = useState<string | null>(null);
  const [showServerUrlBox, setShowServerUrlBox] = useState<boolean>(false);
  const [serverUrlDraft, setServerUrlDraft] = useState<string>(config.cloudServerUrl || '');

  const nowEpoch = currentDate.getTime();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidHHMM(targetTime)) {
      setFormError('Informe um horário válido no formato HH:MM.');
      return;
    }
    setFormError(null);
    onAddSchedule({
      targetTime: targetTime.trim(),
      recurrence,
      punchMode,
      label: label.trim() || undefined,
    });
  };

  const activeJobsCount = config.scheduledJobs.filter((j) => j.enabled).length;

  return (
    <section
      aria-label="Automação Programada e Retorno Automático"
      className="w-full max-w-6xl pf-surface border pf-card-radius p-5 sm:p-6 shadow-xl space-y-5"
    >
      {/* Card Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b pf-border">
        <div className="flex items-center gap-2.5">
          <div className="p-2 pf-bg-accent-soft pf-text-accent pf-control-radius border pf-border-accent">
            <CalendarClock className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-extrabold tracking-tight">
              Programar Ponto Automático &amp; Retorno
            </h3>
            <p className="text-[11px] pf-text-muted">
              Bata o ponto sozinho no horário programado ou ao terminar o intervalo de almoço
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
              !isOnline
                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35'
                : cloudSyncInfo.backendAvailable === false
                  ? 'bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/35'
                  : !isConfigured
                    ? 'pf-surface-muted pf-text-muted pf-border'
                    : cloudSyncInfo.backendAvailable === true
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                      : 'pf-surface-muted pf-text-secondary pf-border'
            }`}
          >
            {!isOnline ? (
              <>
                <CloudOff className="w-3.5 h-3.5" />
                <span>Sem internet (Nuvem assumirá agendados)</span>
              </>
            ) : cloudSyncInfo.backendAvailable === false ? (
              <>
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>Sem servidor 24h (Site estático)</span>
              </>
            ) : !isConfigured ? (
              <>
                <CloudOff className="w-3.5 h-3.5" />
                <span>Configure CPF/Senha para nuvem</span>
              </>
            ) : cloudSyncInfo.backendAvailable === true ? (
              <>
                <Cloud className="w-3.5 h-3.5" />
                <span>
                  Nuvem 24h conectada
                  {cloudSyncInfo.activeCount > 0 ? ` · ${cloudSyncInfo.activeCount} ativo(s)` : ''}
                </span>
              </>
            ) : (
              <>
                <Cloud className="w-3.5 h-3.5" />
                <span>Verificando servidor 24h...</span>
              </>
            )}
          </span>

          <button
            type="button"
            onClick={onSyncCloudNow}
            disabled={cloudSyncInfo.syncing || !isOnline}
            title="Sincronizar programações e execuções com o servidor"
            aria-label="Sincronizar programações com a nuvem"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 pf-surface-muted border pf-border pf-control-radius text-[11px] font-bold hover:opacity-90 transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 pf-text-accent ${cloudSyncInfo.syncing ? 'animate-spin' : ''}`} />
            <span>Sincronizar</span>
          </button>
        </div>
      </div>

      {cloudSyncInfo.error && (
        <div
          role="alert"
          className="px-3.5 py-2.5 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-800 dark:text-amber-200 text-xs font-semibold flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{cloudSyncInfo.error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT (7 cols): Programar Horários Automáticos */}
        <div className="lg:col-span-7 space-y-4">
          <form
            onSubmit={handleSubmit}
            className="pf-surface-muted border pf-border pf-control-radius p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wider pf-text-accent">
                Agendar Horário Automático
              </span>
              <span className="text-[11px] pf-text-muted font-mono">
                {activeJobsCount} {activeJobsCount === 1 ? 'horário ativo' : 'horários ativos'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
              <div className="sm:col-span-4">
                <label
                  htmlFor="pf-schedule-time-input"
                  className="block text-[11px] font-bold pf-text-secondary mb-1"
                >
                  Horário (HH:MM)
                </label>
                <input
                  id="pf-schedule-time-input"
                  type="time"
                  value={targetTime}
                  onChange={(e) => setTargetTime(e.target.value)}
                  required
                  className="w-full px-3 py-2 pf-surface border pf-border rounded-lg font-mono text-sm font-bold pf-ring-accent"
                />
              </div>

              <div className="sm:col-span-4">
                <label
                  htmlFor="pf-schedule-label-select"
                  className="block text-[11px] font-bold pf-text-secondary mb-1"
                >
                  Etapa do Turno
                </label>
                <select
                  id="pf-schedule-label-select"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  className="w-full px-3 py-2 pf-surface border pf-border rounded-lg text-xs font-bold pf-ring-accent"
                >
                  {PRESET_SLOTS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                  <option value="Ponto Programado">Outro / Avulso</option>
                </select>
              </div>

              <div className="sm:col-span-4">
                <label
                  htmlFor="pf-schedule-mode-select"
                  className="block text-[11px] font-bold pf-text-secondary mb-1"
                >
                  Execução
                </label>
                <select
                  id="pf-schedule-mode-select"
                  value={punchMode}
                  onChange={(e) => setPunchMode(e.target.value as ScheduledPunchMode)}
                  className="w-full px-3 py-2 pf-surface border pf-border rounded-lg text-xs font-bold pf-ring-accent"
                >
                  <option value="real">Online (Portal Real)</option>
                  <option value="simulado">Simulado (Teste)</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={recurrence === 'daily'}
                  onChange={(e) => setRecurrence(e.target.checked ? 'daily' : 'once')}
                  className="w-4 h-4 rounded"
                  style={{ accentColor: 'var(--pf-accent)' }}
                />
                <Repeat className="w-3.5 h-3.5 pf-text-accent" />
                <span>Repetir todos os dias neste horário</span>
              </label>

              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 pf-btn-accent pf-control-radius text-xs font-black cursor-pointer transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Ativar Programação</span>
              </button>
            </div>

            {formError && (
              <p className="text-[11px] text-red-600 dark:text-red-400 font-semibold">{formError}</p>
            )}
          </form>

          {/* Scheduled Jobs List */}
          <div className="space-y-2">
            {config.scheduledJobs.length === 0 ? (
              <div className="pf-surface-muted border pf-border pf-control-radius px-4 py-3.5 text-xs pf-text-muted flex items-center gap-2.5">
                <Clock className="w-4 h-4 pf-text-accent shrink-0" />
                <span>
                  Nenhum horário programado ainda. Escolha um horário acima e clique em{' '}
                  <strong className="pf-text-secondary">Ativar Programação</strong> para bater sozinho.
                </span>
              </div>
            ) : (
              config.scheduledJobs.map((job: ScheduledPunchJob) => {
                const isTomorrow =
                  new Date(job.targetEpoch).toDateString() !== currentDate.toDateString();
                const executedHHMM = job.executedAt
                  ? new Date(job.executedAt).toLocaleTimeString('pt-BR', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : job.targetTime;
                const countdownText = job.enabled
                  ? formatScheduleCountdown(job.targetEpoch, nowEpoch)
                  : job.status === 'completed'
                    ? `Batido automaticamente às ${executedHHMM}`
                    : job.status === 'failed'
                      ? 'Falhou'
                      : 'Pausado';

                return (
                  <div
                    key={job.id}
                    className={`pf-surface-muted border pf-control-radius px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 transition ${
                      job.enabled ? 'pf-border-accent' : 'pf-border opacity-75'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono text-base font-black pf-text-accent tabular-nums">
                        {job.targetTime}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-bold truncate">
                            {job.label || 'Ponto Programado'}
                          </span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded pf-surface border pf-border font-semibold">
                            {job.recurrence === 'daily' ? 'Todo dia' : isTomorrow ? 'Amanhã' : 'Hoje'}
                          </span>
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                              job.punchMode === 'simulado'
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            }`}
                          >
                            {job.punchMode === 'simulado' ? 'Simulado' : 'Online'}
                          </span>
                        </div>

                        <div className="text-[11px] pf-text-muted flex items-center gap-1.5 mt-0.5">
                          {job.status === 'completed' && (
                            <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
                          )}
                          {job.status === 'failed' && (
                            <AlertTriangle className="w-3 h-3 text-red-500 shrink-0" />
                          )}
                          <span>
                            {job.enabled
                              ? `Disparo automático ${countdownText}`
                              : job.lastError || countdownText}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onToggleSchedule(job.id)}
                        aria-label={
                          job.enabled
                            ? `Pausar programação das ${job.targetTime}`
                            : `Reativar programação das ${job.targetTime}`
                        }
                        title={job.enabled ? 'Pausar horário' : 'Ativar horário'}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border cursor-pointer transition ${
                          job.enabled
                            ? 'pf-btn-accent border-transparent'
                            : 'pf-surface pf-border pf-text-muted'
                        }`}
                      >
                        <Power className="w-3 h-3" />
                        <span>
                          {job.enabled
                            ? 'Ativo'
                            : job.status === 'completed'
                              ? 'Reagendar'
                              : 'Pausado'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onDeleteSchedule(job.id)}
                        aria-label={`Excluir programação das ${job.targetTime}`}
                        title="Excluir programação"
                        className="p-1.5 rounded-lg pf-surface border pf-border pf-text-muted hover:text-red-500 cursor-pointer transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* RIGHT (5 cols): Retorno Automático do Almoço + Proteção Offline */}
        <div className="lg:col-span-5 space-y-3">
          {/* Optional Auto-Lunch Return */}
          <div
            className={`pf-surface-muted border pf-control-radius p-4 space-y-3 transition ${
              config.autoLunchReturnEnabled ? 'pf-border-accent-solid' : 'pf-border'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-extrabold">
                  <Utensils className="w-3.5 h-3.5 pf-text-accent shrink-0" />
                  <span>Bater retorno do almoço sozinho</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded pf-bg-accent-soft pf-text-accent font-bold">
                    Opcional
                  </span>
                </div>
                <p className="text-[11px] pf-text-muted leading-snug">
                  Quando ativado, assim que o contador do almoço chegar a <strong>00:00</strong>, o
                  app bate seu ponto de volta automaticamente sem precisar tocar no alarme.
                </p>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={config.autoLunchReturnEnabled}
                aria-label="Bater ponto sozinho ao voltar do almoço"
                onClick={() => onToggleAutoLunchReturn(!config.autoLunchReturnEnabled)}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
                  config.autoLunchReturnEnabled
                    ? 'bg-emerald-500'
                    : 'bg-slate-400 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ${
                    config.autoLunchReturnEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {config.autoLunchReturnEnabled && (
              <div className="pt-2 border-t pf-border flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="pf-text-secondary font-semibold">
                  {lunchActive
                    ? `Retorno automático às ${expectedLunchEndStr}`
                    : 'Será armado ao iniciar o próximo almoço'}
                </span>

                <select
                  aria-label="Modo do retorno automático do almoço"
                  value={config.autoLunchReturnMode}
                  onChange={(e) => onChangeAutoLunchMode(e.target.value as ScheduledPunchMode)}
                  className="px-2 py-1 pf-surface border pf-border rounded-md font-bold text-[11px]"
                >
                  <option value="real">Portal Real</option>
                  <option value="simulado">Simulado</option>
                </select>
              </div>
            )}
          </div>

          {/* Offline / Broken Phone / GitHub Hosting Explainer */}
          <div className="pf-surface-muted border pf-border pf-control-radius p-4 space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-extrabold pf-text-accent">
              <WifiOff className="w-3.5 h-3.5 shrink-0" />
              <span>E se o celular quebrar, perder sinal ou eu excluir o app?</span>
            </div>
            <p className="text-[11px] pf-text-secondary leading-relaxed">
              Quando o selo acima mostra <strong className="text-emerald-500">Nuvem 24h conectada</strong>,
              suas programações ficam salvas criptografadas no <strong>servidor Node.js</strong>. Se o
              celular perder sinal, quebrar ou você desinstalar o app depois de programar, o servidor
              executa a batida direto no portal enquanto permanecer ligado.
            </p>
            <p className="text-[10px] pf-text-muted leading-snug">
              <strong>Atenção sobre GitHub e planos gratuitos:</strong> O <strong>GitHub Pages</strong>{' '}
              hospeda apenas site estático (não roda servidor 24h). E em servidores gratuitos que
              hibernam por inatividade, configure um ping automático a cada 1 min para{' '}
              <code className="pf-text-accent">/api/auto-punch/tick</code> para manter os horários ativos.
            </p>

            {onUpdateCloudServerUrl && (
              <div className="pt-1.5 border-t pf-border space-y-2">
                <button
                  type="button"
                  onClick={() => {
                    setServerUrlDraft(config.cloudServerUrl || '');
                    setShowServerUrlBox((v) => !v);
                  }}
                  className="text-[11px] font-bold pf-text-accent hover:underline cursor-pointer"
                >
                  {showServerUrlBox
                    ? 'Ocultar URL do servidor 24h'
                    : config.cloudServerUrl
                      ? `Servidor remoto: ${config.cloudServerUrl} (alterar)`
                      : 'Usando GitHub Pages? Conectar URL do servidor 24h'}
                </button>

                {showServerUrlBox && (
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="url"
                      aria-label="URL do servidor Node 24h"
                      placeholder="https://seu-servidor.run.app"
                      value={serverUrlDraft}
                      onChange={(e) => setServerUrlDraft(e.target.value)}
                      className="flex-1 px-2.5 py-1.5 pf-surface border pf-border rounded-lg text-[11px] font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateCloudServerUrl(serverUrlDraft);
                        setShowServerUrlBox(false);
                      }}
                      className="px-3 py-1.5 pf-btn-accent rounded-lg text-[11px] font-extrabold cursor-pointer shrink-0"
                    >
                      Salvar URL
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
