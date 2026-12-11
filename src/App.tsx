/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback, useTransition, useMemo, useRef } from 'react';
import {
  Settings,
  ExternalLink,
  ShieldAlert,
  Play,
  RotateCw,
  HelpCircle,
  Sparkles,
  TrendingUp,
  Fingerprint,
  Sun,
  Moon,
  Palette,
  Smartphone,
  Eye,
  EyeOff,
  Pin,
  PictureInPicture2,
  X,
  CheckCircle2,
} from 'lucide-react';

import {
  formatTime,
  formatShortTime,
  formatDateBrazilian,
  formatCountdown,
  calculateRemainingSeconds,
  calculateZeroSecondLunchTarget,
  DEFAULT_LUNCH_MINUTES,
  PunchRecord,
  ThemeColor,
  CURATED_THEME_PALETTES,
  BackgroundStyle,
  ClockStyle,
  SurfaceStyle,
  RadiusStyle,
  BackdropSpeed,
  VisualThemeConfig,
  AutoVisibility,
  AlarmSoundId,
  WorkScheduleConfig,
  DEFAULT_WORK_SCHEDULE,
  BancoDeHorasBaselineConfig,
  DEFAULT_BANCO_BASELINE,
  formatLocalRawDate,
  PortalFlowMode,
  normalizePortalMarcacoes,
  computeCustomAccentTokens,
  resolveThemeHexSnapshot,
  maskCredentialDisplay,
  findIncompleteWorkDays,
  buildWidgetPayload,
  BackupImportMode,
  buildExportBackupPayload,
  parseAndMergeBackupPayload,
  timeStringToMinutes,
} from './utils/punch-rules';
import {
  playPunchSuccessSound,
  startAlarmLoop,
  stopAlarmLoop,
  setAlarmSound,
  triggerSystemNotification,
  unlockAudioEngine,
  startLunchBackgroundKeepAlive,
  stopLunchBackgroundKeepAlive,
} from './utils/sound-alarm';
import { CredentialsModal } from './components/CredentialsModal';
import { LunchPromptModal } from './components/LunchPromptModal';
import { PersistentLunchNotification } from './components/PersistentLunchNotification';
import { AlarmReturnModal } from './components/AlarmReturnModal';
import { PunchHistoryCard } from './components/PunchHistoryCard';
import { SettingsModal, VisualPreviewPayload } from './components/SettingsModal';
import { PWAInstallPrompt, OfflineIndicator } from './components/PWAInstallPrompt';
import { MatrixBackground } from './components/MatrixBackground';
import { BancoDeHorasPanel } from './components/BancoDeHorasPanel';
import { MobileWidgetStudio } from './components/MobileWidgetStudio';
import { VisualStudioPanel } from './components/VisualStudioPanel';
import { TestResultModal } from './components/TestResultModal';
import { PortalInteractiveModal } from './components/PortalInteractiveModal';
import { AutoPunchSchedulerCard } from './components/AutoPunchSchedulerCard';
import { FirebaseSyncCard } from './components/FirebaseSyncCard';
import { onAuthStateChanged, User } from 'firebase/auth';
import { auth, signInWithGooglePopup, signOutFirebase } from './firebase';
import {
  deletePunchFromFirestore,
  deleteScheduledJobFromFirestore,
  ensureUserRootDocuments,
  formatFirebaseAuthErrorMessage,
  mergeRemoteJobsWithLocal,
  mergeRemotePunchesWithLocal,
  sanitizeFirestoreDocId,
  subscribeUserFirestoreData,
  syncPunchesBatchToFirestore,
  syncSettingsToFirestore,
  upsertPunchToFirestore,
  upsertScheduledJobToFirestore,
} from './utils/firebase-sync';
import {
  AutoPunchConfig,
  DEFAULT_AUTO_PUNCH_CONFIG,
  ScheduledPunchJob,
  ScheduledPunchMode,
  ScheduledPunchRecurrence,
  ServerAutoPunchExecution,
  advanceJobAfterExecution,
  buildCloudApiUrl,
  computeNextScheduledEpoch,
  isScheduledJobExpired,
  isValidCloudServerUrl,
  reconcileScheduledJobsWithServer,
  reconcileServerExecutions,
  shouldTriggerAutoLunchReturn,
  shouldTriggerScheduledJob,
} from './utils/auto-scheduler';
import {
  OverlayReminderConfig,
  DEFAULT_OVERLAY_REMINDER_CONFIG,
  calculateLiveOverlaySnapshot,
  evaluateOverlayReminderTriggers,
} from './utils/overlay-status';
import {
  registerServiceWorker,
  startMobileLunchNotification,
  clearMobileLunchNotification,
  getMobileNotificationStatus,
  requestMobileNotificationPermission,
  checkMobileLunchNotification,
  fireMobileAlarmNotificationNow,
  syncMobileTodayWidget,
  clearMobileTodayWidget,
  ensureWebPushSubscription,
  getExistingWebPushSubscription,
  scheduleServerLunchPush,
  cancelServerLunchPush,
  scheduleAndroidNativeLunchAlarm,
  cancelAndroidNativeLunchAlarm,
  syncAndroidOverlayStatus,
  stopAndroidOverlayStatus,
  scheduleAndroidNativeWorkloadAlarm,
  cancelAndroidNativeWorkloadAlarm,
  scheduleAndroidNativeHourlyBankReminder,
  cancelAndroidNativeHourlyBankReminder,
  fireMobileWorkloadReachedNotification,
  fireMobileHourlyBankReminder,
  scheduleServerStatusReminders,
  cancelServerStatusReminders,
  MobileNotificationStatus,
} from './utils/service-worker-client';

import {
  COMPANION_AUTO_SYNC_INTERVAL_MS,
  CompanionAutoSyncStatus,
  CompanionStatePayload,
  computeCompanionAutoSyncStatus,
  generateCompanionCode,
  isCompanionHandlingNotifications,
  normalizeCompanionCode,
  parseStoredCredentialsJson,
} from './utils/companion-bridge';

const STORAGE_KEYS = {
  CREDS: 'ponto_pernambucanas_creds_v1',
  HISTORY: 'ponto_pernambucanas_history_v1',
  ACTIVE_LUNCH: 'ponto_pernambucanas_lunch_v1',
  CONFIG: 'ponto_pernambucanas_config_v1',
  COMPANION_CODE: 'ponto_pernambucanas_companion_code_v1',
};

function readLocalStoredCreds(): { usuario: string; senha: string } | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return parseStoredCredentialsJson(localStorage.getItem(STORAGE_KEYS.CREDS));
  } catch {
    return null;
  }
}

async function savePortalCredsToVaultCookie(creds: { usuario: string; senha: string }) {
  if (!creds.usuario || !creds.senha) return;
  try {
    await fetch('/api/portal/save-vault', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(creds),
    });
  } catch {
    // Non-fatal on offline / static hosts
  }
}

const PORTAL_URL =
  'https://pernambucanas.lgcloud.com.br/autenticacao/produtos/SAAA/principal2.aspx?c=pernambucanas';

type AppTab = 'ponto' | 'banco' | 'widget' | 'visual';

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>(() => {
    try {
      const tab = new URLSearchParams(window.location.search).get('tab');
      if (tab === 'banco' || tab === 'widget' || tab === 'visual') return tab;
    } catch {}
    return 'ponto';
  });

  // Current Live Clock State
  const [currentDate, setCurrentDate] = useState<Date>(new Date());
  const currentTime = formatTime(currentDate);
  const currentDateStr = formatDateBrazilian(currentDate);

  // Credentials State (hydrated synchronously to avoid stale closures on ?action=bater_ponto links)
  const initialStoredCreds = useMemo(() => readLocalStoredCreds(), []);
  const [usuario, setUsuario] = useState(() => initialStoredCreds?.usuario || '');
  const [senha, setSenha] = useState(() => initialStoredCreds?.senha || '');
  const [isConfigured, setIsConfigured] = useState(() => Boolean(initialStoredCreds));
  const [showFirstSetupModal, setShowFirstSetupModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const credentialsRef = useRef<{ usuario: string; senha: string }>({
    usuario: initialStoredCreds?.usuario || '',
    senha: initialStoredCreds?.senha || '',
  });
  credentialsRef.current = { usuario, senha };
  const vaultRestorePromiseRef = useRef<Promise<{ usuario: string; senha: string } | null> | null>(
    null
  );

  // Theme & Visual Studio State
  const [themeColor, setThemeColor] = useState<ThemeColor>('yellow');
  const [customAccentHex, setCustomAccentHex] = useState<string>('#facc15');
  const [isDarkMode, setIsDarkMode] = useState<boolean>(true);
  const [backgroundStyle, setBackgroundStyle] = useState<BackgroundStyle>('constellation');
  const [clockStyle, setClockStyle] = useState<ClockStyle>('digital');
  const [surfaceStyle, setSurfaceStyle] = useState<SurfaceStyle>('glass');
  const [radiusStyle, setRadiusStyle] = useState<RadiusStyle>('balanced');
  const [backdropSpeed, setBackdropSpeed] = useState<BackdropSpeed>('normal');
  const [backdropInteractive, setBackdropInteractive] = useState<boolean>(true);
  const [matrixEnabled, setMatrixEnabled] = useState<boolean>(true);
  const [matrixOpacity, setMatrixOpacity] = useState<number>(0.22);
  const [alarmSoundId, setAlarmSoundIdState] = useState<AlarmSoundId>('notification');
  const [visualPreview, setVisualPreview] = useState<VisualPreviewPayload | null>(null);
  const [showQuickThemeMenu, setShowQuickThemeMenu] = useState(false);

  // Privacy Mode + Mobile Screen Widget + Floating Mini-Widget State
  const [privacyMode, setPrivacyMode] = useState<boolean>(false);
  const [widgetPinned, setWidgetPinned] = useState<boolean>(false);
  const [showFloatingMiniWidget, setShowFloatingMiniWidget] = useState<boolean>(false);
  const pipWindowRef = useRef<Window | null>(null);

  // Work Schedule & Banco de Horas State
  const [workSchedule, setWorkSchedule] = useState<WorkScheduleConfig>(DEFAULT_WORK_SCHEDULE);
  const [bancoBaseline, setBancoBaseline] = useState<BancoDeHorasBaselineConfig>(DEFAULT_BANCO_BASELINE);

  // App Settings
  const [lunchDurationMinutes, setLunchDurationMinutes] = useState(DEFAULT_LUNCH_MINUTES);
  const [useSimulation, setUseSimulation] = useState(false);

  // Punch Execution State
  const [isPunching, setIsPunching] = useState(false);
  const [isVerifyingPunches, setIsVerifyingPunches] = useState(false);
  const [punchProgressMessage, setPunchProgressMessage] = useState('');
  const [punchError, setPunchError] = useState<string | null>(null);
  const [appToast, setAppToast] = useState<string | null>(null);

  // Punch History
  const [punches, setPunches] = useState<PunchRecord[]>([]);

  const todayRawStr = useMemo(() => formatLocalRawDate(currentDate), [currentDate]);

  const todayPunches = useMemo(() => {
    const todayStr = currentDateStr.trim().toLowerCase();
    const nowDay = currentDate.getDate();
    const nowMonth = currentDate.getMonth();
    const nowYear = currentDate.getFullYear();

    return punches.filter((p) => {
      if (p.id === 'mock-1' || p.id === 'mock-2') return false;
      if (p.rawDate) return p.rawDate === todayRawStr;
      if (p.dateStr) return p.dateStr.trim().toLowerCase() === todayStr;

      const match = p.id.match(/^punch-(\d+)$/);
      if (match) {
        const d = new Date(Number(match[1]));
        return d.getDate() === nowDay && d.getMonth() === nowMonth && d.getFullYear() === nowYear;
      }
      return false;
    });
  }, [punches, currentDate, currentDateStr, todayRawStr]);

  const incompleteDays = useMemo(
    () => findIncompleteWorkDays(punches, todayRawStr),
    [punches, todayRawStr]
  );

  // Post-punch Lunch Prompt & Portal Modals
  const [showLunchPrompt, setShowLunchPrompt] = useState(false);
  const [lastPunchTime, setLastPunchTime] = useState('');
  const [lastPunchEpoch, setLastPunchEpoch] = useState<number | null>(null);
  const [showPortalInteractive, setShowPortalInteractive] = useState(false);
  const [portalFlowMode, setPortalFlowMode] = useState<PortalFlowMode>('auto_punch');

  // Lunch Countdown State
  const [lunchActive, setLunchActive] = useState(false);
  const [lunchStartEpoch, setLunchStartEpoch] = useState<number | null>(null);
  const [lunchTargetEpoch, setLunchTargetEpoch] = useState<number | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState(DEFAULT_LUNCH_MINUTES * 60);
  const [expectedEndTimeStr, setExpectedEndTimeStr] = useState('');
  const [lunchStartTimeStr, setLunchStartTimeStr] = useState('');
  const [showAlarmModal, setShowAlarmModal] = useState(false);

  // Mobile Notification Permission State
  const [notificationPermission, setNotificationPermission] = useState<MobileNotificationStatus>(() =>
    getMobileNotificationStatus()
  );

  // Scheduled Auto-Punch, Optional Auto-Lunch-Return & Live Overlay Reminders State
  const [autoPunchConfig, setAutoPunchConfig] = useState<AutoPunchConfig>(DEFAULT_AUTO_PUNCH_CONFIG);
  const [overlayReminderConfig, setOverlayReminderConfig] = useState<OverlayReminderConfig>(
    DEFAULT_OVERLAY_REMINDER_CONFIG
  );
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [cloudSyncInfo, setCloudSyncInfo] = useState<{
    activeCount: number;
    backendAvailable: boolean | null;
    syncedAt?: string;
    syncing: boolean;
    error?: string;
  }>({ activeCount: 0, backendAvailable: null, syncing: false });
  const [companionCode, setCompanionCode] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('ponto_pernambucanas_companion_code_v1');
      const norm = normalizeCompanionCode(saved);
      if (norm) return norm;
      const fresh = generateCompanionCode();
      localStorage.setItem('ponto_pernambucanas_companion_code_v1', fresh);
      return fresh;
    } catch {
      return generateCompanionCode();
    }
  });
  const [companionStatus, setCompanionStatus] = useState<{
    syncing: boolean;
    connected?: boolean;
    eventSeq?: number;
    lastSyncEpoch?: number;
    lastAckEpoch?: number | null;
    lastDeviceLabel?: string | null;
    autoSyncStatus?: CompanionAutoSyncStatus;
    lastAutoSyncEpoch?: number | null;
    error?: string;
  }>({ syncing: false, connected: false });

  const companionHandlingNotifications = useMemo(
    () =>
      isCompanionHandlingNotifications({
        lastAckEpoch: companionStatus.lastAckEpoch ?? null,
        sseConnected: Boolean(companionStatus.connected),
        suppressWebWhenCompanionActive: overlayReminderConfig.suppressWebWhenCompanionActive,
      }),
    [
      companionStatus.lastAckEpoch,
      companionStatus.connected,
      overlayReminderConfig.suppressWebWhenCompanionActive,
    ]
  );
  const companionHandlingNotificationsRef = useRef<boolean>(companionHandlingNotifications);
  companionHandlingNotificationsRef.current = companionHandlingNotifications;
  const processedCloudExecIdsRef = useRef<string[]>([]);
  const lastPunchSuccessEpochRef = useRef<number>(0);
  const initialCloudPullDoneRef = useRef<boolean>(false);
  const expiredLunchOnMountRef = useRef<{ duration: number; targetEpoch: number } | null>(null);
  const runningJobIdsRef = useRef<Set<string>>(new Set());
  const skipNextLunchPromptRef = useRef<boolean>(false);
  const activeScheduledJobRef = useRef<{
    jobId: string;
    recurrence: ScheduledPunchRecurrence;
    targetTime: string;
  } | null>(null);
  const autoLunchReturnInFlightRef = useRef<boolean>(false);
  const punchesRef = useRef<PunchRecord[]>([]);
  punchesRef.current = punches;

  // Firebase Auth & Real-Time Firestore Sync State
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [firebaseAuthReady, setFirebaseAuthReady] = useState<boolean>(false);
  const [firebaseSyncStatus, setFirebaseSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');
  const [firebaseLastSyncAt, setFirebaseLastSyncAt] = useState<number | null>(null);
  const [firebaseError, setFirebaseError] = useState<string | null>(null);
  const [firestoreAsyncError, setFirestoreAsyncError] = useState<Error | null>(null);
  const remotePunchIdsRef = useRef<Set<string>>(new Set());
  const remoteJobIdsRef = useRef<Set<string>>(new Set());
  const applyingRemoteFirestoreRef = useRef<boolean>(false);
  if (firestoreAsyncError) {
    throw firestoreAsyncError;
  }

  // Execution Mode State (100% preserved)
  const [humanMode, setHumanMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('pontofacil_human_mode');
      return saved !== null ? saved === 'true' : true;
    } catch {
      return true;
    }
  });
  const [autoVisibility, setAutoVisibility] = useState<AutoVisibility>(() => {
    try {
      const saved = localStorage.getItem('pontofacil_auto_visibility');
      return saved === 'background' ? 'background' : 'visible';
    } catch {
      return 'visible';
    }
  });

  // Portal Test Result Modal State
  const [showTestModal, setShowTestModal] = useState(false);
  const [isTestingPortal, setIsTestingPortal] = useState(false);
  const [portalTestResult, setPortalTestResult] = useState<{
    success: boolean;
    message?: string;
    error?: string;
    isDryRun?: boolean;
    buttonFound?: boolean;
    screenshot?: string;
    screenshots?: Array<{ label: string; dataUrl: string; time?: string }>;
    logs?: string[];
    time?: string;
    executionMode?: 'pessoa_fisica' | 'http';
  } | null>(null);

  const [, startTransition] = useTransition();

  const showTimedToast = useCallback((msg: string) => {
    setAppToast(msg);
    setTimeout(() => setAppToast((prev) => (prev === msg ? null : prev)), 4000);
  }, []);

  // Load persistent state on mount (with encrypted cookie vault fallback if localStorage is missing)
  useEffect(() => {
    try {
      const localCreds = readLocalStoredCreds();
      if (localCreds) {
        setUsuario(localCreds.usuario);
        setSenha(localCreds.senha);
        credentialsRef.current = localCreds;
        setIsConfigured(true);
        setShowFirstSetupModal(false);
        void savePortalCredsToVaultCookie(localCreds);
      } else {
        const restorePromise = (async () => {
          try {
            const res = await fetch('/api/portal/restore-vault', { cache: 'no-store' });
            const contentType = res.headers.get('content-type') || '';
            if (res.ok && contentType.includes('application/json')) {
              const data = (await res.json()) as {
                ok?: boolean;
                usuario?: string;
                senha?: string;
              };
              if (data.ok && data.usuario && data.senha) {
                const restored = { usuario: data.usuario.trim(), senha: data.senha };
                localStorage.setItem(STORAGE_KEYS.CREDS, JSON.stringify(restored));
                credentialsRef.current = restored;
                setUsuario(restored.usuario);
                setSenha(restored.senha);
                setIsConfigured(true);
                setShowFirstSetupModal(false);
                return restored;
              }
            }
          } catch {
            // Ignore offline / static host restore errors
          }
          setShowFirstSetupModal(true);
          return null;
        })();
        vaultRestorePromiseRef.current = restorePromise;
      }

      const storedConfig = localStorage.getItem(STORAGE_KEYS.CONFIG);
      if (storedConfig) {
        const parsedCfg = JSON.parse(storedConfig);
        if (parsedCfg.lunchDurationMinutes) setLunchDurationMinutes(parsedCfg.lunchDurationMinutes);
        if (typeof parsedCfg.useSimulation === 'boolean') setUseSimulation(parsedCfg.useSimulation);
        if (parsedCfg.themeColor) setThemeColor(parsedCfg.themeColor);
        if (parsedCfg.customAccentHex) setCustomAccentHex(parsedCfg.customAccentHex);
        if (typeof parsedCfg.isDarkMode === 'boolean') setIsDarkMode(parsedCfg.isDarkMode);
        if (parsedCfg.backgroundStyle) setBackgroundStyle(parsedCfg.backgroundStyle);
        if (parsedCfg.clockStyle) setClockStyle(parsedCfg.clockStyle);
        if (parsedCfg.surfaceStyle) setSurfaceStyle(parsedCfg.surfaceStyle);
        if (parsedCfg.radiusStyle) setRadiusStyle(parsedCfg.radiusStyle);
        if (parsedCfg.backdropSpeed) setBackdropSpeed(parsedCfg.backdropSpeed);
        if (typeof parsedCfg.backdropInteractive === 'boolean') {
          setBackdropInteractive(parsedCfg.backdropInteractive);
        }
        if (typeof parsedCfg.privacyMode === 'boolean') setPrivacyMode(parsedCfg.privacyMode);
        if (typeof parsedCfg.widgetPinned === 'boolean') setWidgetPinned(parsedCfg.widgetPinned);
        if (parsedCfg.autoVisibility === 'background' || parsedCfg.autoVisibility === 'visible') {
          setAutoVisibility(parsedCfg.autoVisibility);
        }
        if (typeof parsedCfg.matrixEnabled === 'boolean') setMatrixEnabled(parsedCfg.matrixEnabled);
        if (typeof parsedCfg.matrixOpacity === 'number') setMatrixOpacity(parsedCfg.matrixOpacity);
        if (parsedCfg.alarmSoundId) {
          setAlarmSoundIdState(parsedCfg.alarmSoundId);
          setAlarmSound(parsedCfg.alarmSoundId);
        }
        if (parsedCfg.workSchedule) setWorkSchedule(parsedCfg.workSchedule);
        if (parsedCfg.bancoBaseline) setBancoBaseline(parsedCfg.bancoBaseline);
        if (parsedCfg.autoPunchConfig) {
          setAutoPunchConfig({
            ...DEFAULT_AUTO_PUNCH_CONFIG,
            ...parsedCfg.autoPunchConfig,
            scheduledJobs: Array.isArray(parsedCfg.autoPunchConfig.scheduledJobs)
              ? parsedCfg.autoPunchConfig.scheduledJobs
              : [],
          });
        }
        if (parsedCfg.overlayReminderConfig) {
          setOverlayReminderConfig({
            ...DEFAULT_OVERLAY_REMINDER_CONFIG,
            ...parsedCfg.overlayReminderConfig,
          });
        }
        if (Array.isArray(parsedCfg.processedCloudExecIds)) {
          processedCloudExecIdsRef.current = parsedCfg.processedCloudExecIds;
        }
      }

      const storedHistory = localStorage.getItem(STORAGE_KEYS.HISTORY);
      if (storedHistory) {
        try {
          const parsed: PunchRecord[] = JSON.parse(storedHistory);
          let changed = false;
          const migrated = parsed.map((p) => {
            if ((p.id === 'mock-1' || p.id === 'mock-2') && p.rawDate !== '2026-11-10') {
              changed = true;
              return {
                ...p,
                dateStr: '10 de novembro de 2026 - ter',
                rawDate: '2026-11-10',
              };
            }
            return p;
          });
          if (changed) localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(migrated));
          setPunches(migrated);
        } catch {
          setPunches([]);
        }
      } else {
        const initialMock: PunchRecord[] = [
          {
            id: 'mock-1',
            time: '07:39:12',
            shortTime: '07:39',
            dateStr: '10 de novembro de 2026 - ter',
            rawDate: '2026-11-10',
            isLunch: false,
            type: 'entrada',
            status: 'confirmado',
          },
          {
            id: 'mock-2',
            time: '11:38:05',
            shortTime: '11:38',
            dateStr: '10 de novembro de 2026 - ter',
            rawDate: '2026-11-10',
            isLunch: true,
            type: 'almoco_ida',
            status: 'confirmado',
          },
        ];
        setPunches(initialMock);
        localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(initialMock));
      }

      const storedLunch = localStorage.getItem(STORAGE_KEYS.ACTIVE_LUNCH);
      if (storedLunch) {
        const parsedLunch = JSON.parse(storedLunch);
        const now = Date.now();
        const duration = parsedLunch.durationMinutes || DEFAULT_LUNCH_MINUTES;
        const zeroed = calculateZeroSecondLunchTarget(parsedLunch.startEpoch, duration);
        const targetEpoch =
          typeof parsedLunch.targetEpoch === 'number' && Number.isFinite(parsedLunch.targetEpoch)
            ? parsedLunch.targetEpoch
            : zeroed.targetEpoch;
        const startEpochToUse =
          typeof parsedLunch.targetEpoch === 'number' && Number.isFinite(parsedLunch.targetEpoch)
            ? parsedLunch.startEpoch
            : zeroed.startMinuteEpoch;
        const endStrToUse =
          typeof parsedLunch.targetEpoch === 'number' && Number.isFinite(parsedLunch.targetEpoch)
            ? parsedLunch.expectedEndTimeStr
            : zeroed.expectedEndTimeStr;

        const left = calculateRemainingSeconds(startEpochToUse, duration, now, targetEpoch);

        if (left > 0) {
          setLunchActive(true);
          setLunchStartEpoch(startEpochToUse);
          setLunchTargetEpoch(targetEpoch);
          setRemainingSeconds(left);
          setLunchDurationMinutes(duration);
          setLunchStartTimeStr(parsedLunch.startTimeStr);
          setExpectedEndTimeStr(endStrToUse);
          startMobileLunchNotification(startEpochToUse, duration, endStrToUse, targetEpoch);
          void scheduleServerLunchPush(targetEpoch, duration, endStrToUse);
          scheduleAndroidNativeLunchAlarm(targetEpoch, endStrToUse);
          if (targetEpoch !== parsedLunch.targetEpoch) {
            localStorage.setItem(
              STORAGE_KEYS.ACTIVE_LUNCH,
              JSON.stringify({
                ...parsedLunch,
                startEpoch: startEpochToUse,
                targetEpoch,
                expectedEndTimeStr: endStrToUse,
              })
            );
          }
        } else {
          // Defer final expired-lunch action until cloud execution status is checked so we know
          // whether the 24h cloud server already executed `lunch_return` while the app was closed.
          expiredLunchOnMountRef.current = { duration, targetEpoch };
        }
      }
    } catch (e) {
      console.warn('Error reading from localStorage:', e);
      setShowFirstSetupModal(true);
    }
  }, [currentDateStr, alarmSoundId]);

  // Real-time clock interval
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentDate(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const persistConfigPatch = useCallback((patch: Record<string, unknown>) => {
    try {
      const existingRaw = localStorage.getItem(STORAGE_KEYS.CONFIG);
      const parsed = existingRaw ? JSON.parse(existingRaw) : {};
      localStorage.setItem(STORAGE_KEYS.CONFIG, JSON.stringify({ ...parsed, ...patch }));
    } catch {}
  }, []);

  const syncAutoPunchToServer = useCallback(
    async (
      cfgOverride?: AutoPunchConfig,
      lunchOverride?: { active: boolean; targetEpoch: number | null; expectedEndStr: string }
    ) => {
      if (!usuario || !senha) return;
      const cfg = cfgOverride || autoPunchConfig;
      const isLunchActiveNow = lunchOverride ? lunchOverride.active : lunchActive;
      const targetLunchEpoch = lunchOverride ? lunchOverride.targetEpoch : lunchTargetEpoch;
      const endLunchStr = lunchOverride ? lunchOverride.expectedEndStr : expectedEndTimeStr;

      if (typeof navigator !== 'undefined' && !navigator.onLine) return;

      const jobsPayload: Array<{
        jobId: string;
        kind: 'scheduled' | 'lunch_return';
        targetTime: string;
        targetEpoch: number;
        recurrence: ScheduledPunchRecurrence;
        mode: ScheduledPunchMode;
        enabled: boolean;
        label?: string;
      }> = cfg.scheduledJobs
        .filter((j) => j.enabled)
        .map((j) => ({
          jobId: j.id,
          kind: 'scheduled',
          targetTime: j.targetTime,
          targetEpoch: j.targetEpoch,
          recurrence: j.recurrence,
          mode: j.punchMode,
          enabled: true,
          label: j.label,
        }));

      if (cfg.autoLunchReturnEnabled && isLunchActiveNow && targetLunchEpoch) {
        jobsPayload.push({
          jobId: 'lunch-auto-return',
          kind: 'lunch_return',
          targetTime: (endLunchStr || '--:--').slice(0, 5),
          targetEpoch: targetLunchEpoch,
          recurrence: 'once',
          mode: cfg.autoLunchReturnMode || (useSimulation ? 'simulado' : 'real'),
          enabled: true,
          label: 'Retorno automático do almoço',
        });
      }

      const cloudBaseUrl = cfg.cloudServerUrl;
      setCloudSyncInfo((prev) => ({ ...prev, syncing: true, error: undefined }));
      try {
        const subscription = await getExistingWebPushSubscription();
        const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo';
        const res = await fetch(buildCloudApiUrl('/api/auto-punch/schedule', cloudBaseUrl), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            usuario,
            senha,
            timeZone,
            timezoneOffsetMinutes: new Date().getTimezoneOffset(),
            jobs: jobsPayload,
            subscription,
          }),
        });
        const contentType = res.headers.get('content-type') || '';
        const data = contentType.includes('application/json')
          ? ((await res.json().catch(() => ({}))) as {
              ok?: boolean;
              serverMode?: string;
              activeCount?: number;
              error?: string;
            })
          : {};
        if (res.ok && data.ok && data.serverMode === 'node-24h') {
          setCloudSyncInfo({
            activeCount: data.activeCount ?? jobsPayload.length,
            backendAvailable: true,
            syncedAt: new Date().toISOString(),
            syncing: false,
          });
        } else {
          const isStaticHost = res.status === 404 || res.status === 405 || !contentType.includes('application/json');
          setCloudSyncInfo((prev) => ({
            ...prev,
            backendAvailable: isStaticHost ? false : prev.backendAvailable,
            syncing: false,
            error: isStaticHost
              ? 'Hospedagem estática detectada (ex: GitHub Pages). Sem servidor 24h conectado.'
              : data.error || 'Falha ao sincronizar com a nuvem.',
          }));
        }
      } catch {
        setCloudSyncInfo((prev) => ({
          ...prev,
          backendAvailable: false,
          syncing: false,
          error: 'Servidor 24h inacessível ou sem conexão no momento.',
        }));
      }
    },
    [
      usuario,
      senha,
      autoPunchConfig,
      lunchActive,
      lunchTargetEpoch,
      expectedEndTimeStr,
      useSimulation,
    ]
  );

  const executeAutoLunchReturnRef = useRef<() => Promise<void>>(async () => {});

  const pullCloudExecutionStatus = useCallback(async () => {
    const resolvePendingExpiredMountLunch = (executions: ServerAutoPunchExecution[] = []) => {
      const pending = expiredLunchOnMountRef.current;
      if (!pending) return;
      expiredLunchOnMountRef.current = null;

      localStorage.removeItem(STORAGE_KEYS.ACTIVE_LUNCH);
      setLunchActive(false);
      setLunchTargetEpoch(null);

      const lunchDone = executions.find(
        (ex) =>
          ex.kind === 'lunch_return' &&
          ex.success &&
          Math.abs(new Date(ex.executedAtIso).getTime() - pending.targetEpoch) < 15 * 60 * 1000
      );
      if (lunchDone) return;

      const elapsedMs = Date.now() - pending.targetEpoch;
      if (autoPunchConfig.autoLunchReturnEnabled && elapsedMs >= 0 && elapsedMs <= 15 * 60 * 1000) {
        if (!autoLunchReturnInFlightRef.current) {
          void executeAutoLunchReturnRef.current();
        }
        return;
      }

      setShowAlarmModal(true);
      startAlarmLoop(alarmSoundId);
      fireMobileAlarmNotificationNow(pending.duration);
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      initialCloudPullDoneRef.current = true;
      resolvePendingExpiredMountLunch([]);
      return;
    }
    try {
      const res = await fetch(
        buildCloudApiUrl('/api/auto-punch/status', autoPunchConfig.cloudServerUrl),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ usuario: usuario || '' }),
        }
      );
      const contentType = res.headers.get('content-type') || '';
      if (!res.ok || !contentType.includes('application/json')) {
        setCloudSyncInfo((prev) => ({
          ...prev,
          backendAvailable: false,
          error:
            res.status === 404 || !contentType.includes('application/json')
              ? 'Este endereço não possui servidor Node 24h ativo (ex: GitHub Pages estático).'
              : prev.error,
        }));
        resolvePendingExpiredMountLunch([]);
        return;
      }
      const data = (await res.json()) as {
        ok?: boolean;
        serverMode?: string;
        cloudBackupActive?: boolean;
        jobs?: Array<{
          jobId: string;
          enabled: boolean;
          targetEpoch: number;
          completedAt?: number;
        }>;
        executions?: ServerAutoPunchExecution[];
      };

      const hasNodeBackend = Boolean(data.ok && (data.serverMode === 'node-24h' || data.cloudBackupActive));
      if (!hasNodeBackend) {
        setCloudSyncInfo((prev) => ({ ...prev, backendAvailable: false }));
        resolvePendingExpiredMountLunch([]);
        return;
      }

      const activeFromServer = Array.isArray(data.jobs)
        ? data.jobs.filter((j) => j.enabled).length
        : 0;

      setCloudSyncInfo((prev) => ({
        ...prev,
        backendAvailable: true,
        activeCount: usuario ? activeFromServer : prev.activeCount,
        syncedAt: new Date().toISOString(),
        error: undefined,
      }));

      if (!usuario) {
        resolvePendingExpiredMountLunch([]);
        return;
      }

      const executions = Array.isArray(data.executions) ? data.executions : [];
      if (executions.length > 0) {
        const prevProcessed = new Set(processedCloudExecIdsRef.current);
        const reconciled = reconcileServerExecutions(
          punchesRef.current,
          executions,
          processedCloudExecIdsRef.current
        );
        if (reconciled.processedIds.length !== processedCloudExecIdsRef.current.length) {
          processedCloudExecIdsRef.current = reconciled.processedIds.slice(-100);
          persistConfigPatch({ processedCloudExecIds: processedCloudExecIdsRef.current });
        }
        if (reconciled.newlyAdded.length > 0) {
          lastPunchSuccessEpochRef.current = Math.max(lastPunchSuccessEpochRef.current, Date.now());
          setPunchError(null);
          setPunches(reconciled.punches);
          localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(reconciled.punches));
          playPunchSuccessSound();
          const latest = reconciled.newlyAdded[0];
          showTimedToast(
            `☁️ Ponto automático registrado pela nuvem às ${latest.shortTime || latest.time}!`
          );
        }

        // Surface new cloud automation failures (e.g., wrong password or portal lockout)
        // only when no newer successful punch has happened since that execution.
        const recentFailure = executions.find((ex) => {
          if (ex.success || prevProcessed.has(ex.executionId)) return false;
          const exTime = new Date(ex.executedAtIso).getTime();
          return (
            Number.isFinite(exTime) &&
            Date.now() - exTime < 30 * 60 * 1000 &&
            exTime > lastPunchSuccessEpochRef.current
          );
        });
        if (recentFailure) {
          setPunchError(
            recentFailure.error ||
              'Falha na execução automática em 2º plano / nuvem. Verifique login e senha.'
          );
        }

        const lunchDone = executions.find(
          (ex) =>
            ex.kind === 'lunch_return' &&
            ex.success &&
            lunchTargetEpoch &&
            Math.abs(new Date(ex.executedAtIso).getTime() - lunchTargetEpoch) < 15 * 60 * 1000
        );
        if (lunchDone && lunchActive) {
          stopAlarmLoop();
          stopLunchBackgroundKeepAlive();
          setShowAlarmModal(false);
          setLunchActive(false);
          setLunchTargetEpoch(null);
          clearMobileLunchNotification();
          void cancelServerLunchPush();
          cancelAndroidNativeLunchAlarm();
          localStorage.removeItem(STORAGE_KEYS.ACTIVE_LUNCH);
        }
      }

      resolvePendingExpiredMountLunch(executions);

      const serverJobs = Array.isArray(data.jobs) ? data.jobs : [];
      if (serverJobs.length > 0 || executions.length > 0) {
        setAutoPunchConfig((prev) => {
          const reconciledJobs = reconcileScheduledJobsWithServer(
            prev.scheduledJobs,
            serverJobs,
            executions
          );
          if (!reconciledJobs.changed) return prev;
          const updated = { ...prev, scheduledJobs: reconciledJobs.jobs };
          persistConfigPatch({ autoPunchConfig: updated });
          return updated;
        });
      }
    } catch {
      setCloudSyncInfo((prev) => ({
        ...prev,
        backendAvailable: false,
      }));
      resolvePendingExpiredMountLunch([]);
    } finally {
      initialCloudPullDoneRef.current = true;
    }
  }, [
    usuario,
    autoPunchConfig.cloudServerUrl,
    autoPunchConfig.autoLunchReturnEnabled,
    alarmSoundId,
    lunchActive,
    lunchTargetEpoch,
    persistConfigPatch,
    showTimedToast,
  ]);

  const triggerLunchCompletedAlarm = useCallback(
    (durationMins: number) => {
      setLunchActive(false);
      setLunchTargetEpoch(null);
      stopLunchBackgroundKeepAlive();
      localStorage.removeItem(STORAGE_KEYS.ACTIVE_LUNCH);

      if (autoPunchConfig.autoLunchReturnEnabled && !autoLunchReturnInFlightRef.current) {
        void executeAutoLunchReturnRef.current();
        return;
      }

      startAlarmLoop(alarmSoundId);
      setShowAlarmModal(true);
      const durLabel = durationMins === 60 ? '1 hora' : `${durationMins} min`;
      if (!companionHandlingNotificationsRef.current) {
        fireMobileAlarmNotificationNow(durationMins);
        triggerSystemNotification(
          `⏰ Intervalo de Almoço Concluído (${durLabel})!`,
          'Hora de retornar! Deseja abrir o portal e bater o ponto de retorno agora?'
        );
      }
    },
    [alarmSoundId, autoPunchConfig.autoLunchReturnEnabled]
  );

  // Lunch Countdown ticker
  useEffect(() => {
    if (!lunchActive || !lunchStartEpoch) return;
    const tick = () => {
      const left = calculateRemainingSeconds(
        lunchStartEpoch,
        lunchDurationMinutes,
        Date.now(),
        lunchTargetEpoch ?? undefined
      );
      setRemainingSeconds(left);
      if (
        shouldTriggerAutoLunchReturn(lunchActive, left, autoPunchConfig) ||
        left <= 0
      ) {
        triggerLunchCompletedAlarm(lunchDurationMinutes);
        return true;
      }
      return false;
    };
    const interval = setInterval(() => {
      if (tick()) clearInterval(interval);
    }, 1000);
    return () => clearInterval(interval);
  }, [
    lunchActive,
    lunchStartEpoch,
    lunchTargetEpoch,
    lunchDurationMinutes,
    autoPunchConfig,
    triggerLunchCompletedAlarm,
  ]);

  // Immediate catch-up on app foreground & network reconnection
  useEffect(() => {
    const handleResumeCheck = () => {
      setIsOnline(typeof navigator !== 'undefined' ? navigator.onLine : true);
      setNotificationPermission(getMobileNotificationStatus());
      checkMobileLunchNotification();
      void pullCloudExecutionStatus();
      if (lunchActive && lunchStartEpoch) {
        const left = calculateRemainingSeconds(
          lunchStartEpoch,
          lunchDurationMinutes,
          Date.now(),
          lunchTargetEpoch ?? undefined
        );
        setRemainingSeconds(left);
        if (left <= 0) triggerLunchCompletedAlarm(lunchDurationMinutes);
      }
    };
    const handleOffline = () => setIsOnline(false);
    const handleOnline = () => {
      setIsOnline(true);
      initialCloudPullDoneRef.current = false;
      void pullCloudExecutionStatus().then(() => syncAutoPunchToServer());
    };
    document.addEventListener('visibilitychange', handleResumeCheck);
    window.addEventListener('focus', handleResumeCheck);
    window.addEventListener('pageshow', handleResumeCheck);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      document.removeEventListener('visibilitychange', handleResumeCheck);
      window.removeEventListener('focus', handleResumeCheck);
      window.removeEventListener('pageshow', handleResumeCheck);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [
    lunchActive,
    lunchStartEpoch,
    lunchTargetEpoch,
    lunchDurationMinutes,
    triggerLunchCompletedAlarm,
    pullCloudExecutionStatus,
    syncAutoPunchToServer,
  ]);

  const overlaySnapshot = useMemo(
    () =>
      calculateLiveOverlaySnapshot({
        punches,
        todayPunches,
        schedule: workSchedule,
        baseline: bancoBaseline,
        nowDate: currentDate,
        lunchActive,
        lunchStartEpoch,
        lunchTargetEpoch,
        lunchDurationMinutes,
        expectedLunchEndStr: expectedEndTimeStr,
        privacyMode,
      }),
    [
      punches,
      todayPunches,
      workSchedule,
      bancoBaseline,
      currentDate,
      lunchActive,
      lunchStartEpoch,
      lunchTargetEpoch,
      lunchDurationMinutes,
      expectedEndTimeStr,
      privacyMode,
    ]
  );

  const overlayEval = useMemo(
    () =>
      evaluateOverlayReminderTriggers({
        snapshot: overlaySnapshot,
        config: overlayReminderConfig,
        nowMs: currentDate.getTime(),
        todayRaw: todayRawStr,
      }),
    [overlaySnapshot, overlayReminderConfig, currentDate, todayRawStr]
  );

  const lastLocalOverlayModeChangeRef = useRef<number>(0);
  const currentOverlayModeRef = useRef(overlayReminderConfig.overlayMode);
  currentOverlayModeRef.current = overlayReminderConfig.overlayMode;

  const handleUpdateOverlayConfig = useCallback(
    (patch: Partial<OverlayReminderConfig>) => {
      if (patch.overlayMode !== undefined) {
        lastLocalOverlayModeChangeRef.current = Date.now();
      }
      setOverlayReminderConfig((prev) => {
        const next = { ...prev, ...patch };
        persistConfigPatch({ overlayReminderConfig: next });
        return next;
      });
    },
    [persistConfigPatch]
  );

  const handleTriggerHourlyBankReminderNow = useCallback(() => {
    unlockAudioEngine();
    const nowMs = Date.now();
    handleUpdateOverlayConfig({ lastHourlyBankReminderEpoch: nowMs });
    const title = `⏱️ Banco de Horas Agora: ${overlaySnapshot.liveBankFormatted}`;
    const body = `${overlaySnapshot.workloadStatusText} • Hoje: ${overlaySnapshot.todayDeltaFormatted}`;
    showTimedToast(`${title} (${overlaySnapshot.workloadStatusText})`);
    playPunchSuccessSound();
    if (!companionHandlingNotificationsRef.current) {
      void fireMobileHourlyBankReminder(title, body);
      triggerSystemNotification(title, body);
    }
  }, [handleUpdateOverlayConfig, overlaySnapshot, showTimedToast]);

  // Evaluate workload completion + 1-hour Banco de Horas triggers automatically
  useEffect(() => {
    const nowMs = currentDate.getTime();
    if (overlayEval.shouldInitializeHourlyAnchor) {
      handleUpdateOverlayConfig({ lastHourlyBankReminderEpoch: nowMs });
      return;
    }

    if (overlayEval.shouldFireWorkloadAlert) {
      handleUpdateOverlayConfig({ lastWorkloadAlertDateRaw: todayRawStr });
      const title = '✅ Carga Horária do Dia Concluída!';
      const body = `Você completou sua carga diária (${overlaySnapshot.workloadStatusText}). Banco atual: ${overlaySnapshot.liveBankFormatted}.`;
      showTimedToast(`✅ Carga horária de hoje 100% atingida! Banco: ${overlaySnapshot.liveBankFormatted}`);
      playPunchSuccessSound();
      if (!companionHandlingNotificationsRef.current) {
        void fireMobileWorkloadReachedNotification(title, body);
        triggerSystemNotification(title, body);
      }
      if (overlayReminderConfig.autoOpenOverlay && typeof window !== 'undefined') {
        setShowFloatingMiniWidget(true);
      }
    }

    if (overlayEval.shouldFireHourlyBankAlert) {
      handleUpdateOverlayConfig({ lastHourlyBankReminderEpoch: nowMs });
      const title = `⏱️ Banco de Horas Agora: ${overlaySnapshot.liveBankFormatted}`;
      const body = `Carga: ${overlaySnapshot.workloadStatusText} • Almoço: ${overlaySnapshot.lunchStatusText} • Hoje: ${overlaySnapshot.todayDeltaFormatted}`;
      showTimedToast(`${title} • Carga: ${overlaySnapshot.workloadPercent}%`);
      if (!companionHandlingNotificationsRef.current) {
        void fireMobileHourlyBankReminder(title, body);
        triggerSystemNotification(title, body);
      }
    }
  }, [
    currentDate,
    todayRawStr,
    overlayEval,
    overlaySnapshot,
    overlayReminderConfig.autoOpenOverlay,
    handleUpdateOverlayConfig,
    showTimedToast,
  ]);

  // Sync live status to Android native OverlayStatusService & AlarmManager receivers
  useEffect(() => {
    if (overlayReminderConfig.autoOpenOverlay) {
      syncAndroidOverlayStatus({
        workloadText: `Carga: ${overlaySnapshot.workloadStatusText}`,
        lunchText: `Almoço: ${overlaySnapshot.lunchStatusText}`,
        bankText: `Banco: ${overlaySnapshot.liveBankFormatted} (${overlaySnapshot.todayDeltaFormatted})`,
        workloadReached: overlaySnapshot.isWorkloadReached,
      });
    } else {
      stopAndroidOverlayStatus();
    }

    if (overlayReminderConfig.workloadAlertEnabled && overlaySnapshot.workloadTargetEpoch) {
      scheduleAndroidNativeWorkloadAlarm(
        overlaySnapshot.workloadTargetEpoch,
        `Carga diária concluída! Banco atual: ${overlaySnapshot.liveBankFormatted}`
      );
    } else {
      cancelAndroidNativeWorkloadAlarm();
    }

    if (overlayReminderConfig.hourlyBankReminderEnabled && overlayEval.nextHourlyReminderEpoch) {
      scheduleAndroidNativeHourlyBankReminder(
        overlayEval.nextHourlyReminderEpoch,
        `Banco atual: ${overlaySnapshot.liveBankFormatted} · ${overlaySnapshot.workloadStatusText}`
      );
    } else {
      cancelAndroidNativeHourlyBankReminder();
    }
  }, [
    overlayReminderConfig.autoOpenOverlay,
    overlayReminderConfig.workloadAlertEnabled,
    overlayReminderConfig.hourlyBankReminderEnabled,
    overlaySnapshot.workloadStatusText,
    overlaySnapshot.lunchStatusText,
    overlaySnapshot.liveBankFormatted,
    overlaySnapshot.todayDeltaFormatted,
    overlaySnapshot.isWorkloadReached,
    overlaySnapshot.workloadTargetEpoch,
    overlayEval.nextHourlyReminderEpoch,
  ]);

  // Schedule server Web Push reminders on state transitions (minute-level / config changes)
  const lastServerRemSyncKeyRef = useRef<string>('');
  useEffect(() => {
    if (!isConfigured) return;
    if (
      companionHandlingNotifications ||
      (!overlayReminderConfig.workloadAlertEnabled && !overlayReminderConfig.hourlyBankReminderEnabled)
    ) {
      if (lastServerRemSyncKeyRef.current !== 'off') {
        lastServerRemSyncKeyRef.current = 'off';
        void cancelServerStatusReminders();
      }
      return;
    }

    const syncKey = [
      overlayReminderConfig.workloadAlertEnabled,
      overlaySnapshot.workloadTargetEpoch ?? 0,
      overlayReminderConfig.hourlyBankReminderEnabled,
      overlayEval.nextHourlyReminderEpoch ?? 0,
      overlaySnapshot.shiftActiveNow,
      todayPunches.length,
    ].join('|');

    if (syncKey === lastServerRemSyncKeyRef.current) return;
    lastServerRemSyncKeyRef.current = syncKey;

    void scheduleServerStatusReminders({
      workloadAlertEnabled: overlayReminderConfig.workloadAlertEnabled,
      workloadTargetEpoch: overlaySnapshot.workloadTargetEpoch,
      expectedMinutesToday: overlaySnapshot.expectedMinutes,
      workedMinutesAtSync: overlaySnapshot.workedMinutes,
      hourlyBankEnabled: overlayReminderConfig.hourlyBankReminderEnabled,
      nextHourlyEpoch: overlayEval.nextHourlyReminderEpoch,
      liveBankAtSyncMinutes: overlaySnapshot.liveBankTotalMinutes,
      shiftActiveNow: overlaySnapshot.shiftActiveNow,
      syncedAtEpoch: Date.now(),
    });
  }, [
    isConfigured,
    companionHandlingNotifications,
    todayPunches.length,
    overlayReminderConfig.workloadAlertEnabled,
    overlayReminderConfig.hourlyBankReminderEnabled,
    overlaySnapshot.workloadTargetEpoch,
    overlaySnapshot.expectedMinutes,
    overlaySnapshot.workedMinutes,
    overlaySnapshot.liveBankTotalMinutes,
    overlaySnapshot.shiftActiveNow,
    overlayEval.nextHourlyReminderEpoch,
  ]);

  // Sync live daily punch widget + Document PiP window cleanly via textContent (no raw HTML injection)
  useEffect(() => {
    const payload = buildWidgetPayload(todayPunches, workSchedule, currentDate, privacyMode);
    if (widgetPinned && !companionHandlingNotifications) {
      syncMobileTodayWidget(
        {
          ...payload,
          notificationTitle: overlaySnapshot.summaryNotificationTitle,
          notificationBody: overlaySnapshot.summaryNotificationBody,
        },
        true
      );
    } else {
      syncMobileTodayWidget(payload, false);
    }

    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      const doc = pipWindowRef.current.document;
      const clockEl = doc.getElementById('pf-pip-clock');
      const workloadEl = doc.getElementById('pf-pip-workload');
      const lunchEl = doc.getElementById('pf-pip-lunch');
      const bankEl = doc.getElementById('pf-pip-bank');
      const statusEl = doc.getElementById('pf-pip-status');
      if (clockEl) clockEl.textContent = privacyMode ? '••:••:••' : currentTime;
      if (workloadEl) workloadEl.textContent = `Carga: ${overlaySnapshot.workloadStatusText}`;
      if (lunchEl) lunchEl.textContent = `Almoço: ${overlaySnapshot.lunchStatusText}`;
      if (bankEl) {
        bankEl.textContent = `Banco: ${overlaySnapshot.liveBankFormatted} (${overlaySnapshot.todayDeltaFormatted})`;
      }
      if (statusEl) statusEl.textContent = `Próx: ${payload.nextPunchLabel}`;
    }
  }, [
    todayPunches,
    workSchedule,
    widgetPinned,
    companionHandlingNotifications,
    privacyMode,
    currentTime,
    currentDate,
    overlaySnapshot,
  ]);

  const handleSaveCredentials = (credentials: { usuario: string; senha: string }) => {
    setUsuario(credentials.usuario);
    setSenha(credentials.senha);
    credentialsRef.current = credentials;
    setIsConfigured(true);
    setShowFirstSetupModal(false);
    localStorage.setItem(STORAGE_KEYS.CREDS, JSON.stringify(credentials));
    void savePortalCredsToVaultCookie(credentials);
  };

  const handleUpdateVisual = useCallback(
    (patch: Partial<VisualThemeConfig>) => {
      if (patch.themeColor !== undefined) setThemeColor(patch.themeColor);
      if (patch.customAccentHex !== undefined) setCustomAccentHex(patch.customAccentHex);
      if (patch.isDarkMode !== undefined) setIsDarkMode(patch.isDarkMode);
      if (patch.backgroundStyle !== undefined) setBackgroundStyle(patch.backgroundStyle);
      if (patch.clockStyle !== undefined) setClockStyle(patch.clockStyle);
      if (patch.surfaceStyle !== undefined) setSurfaceStyle(patch.surfaceStyle);
      if (patch.radiusStyle !== undefined) setRadiusStyle(patch.radiusStyle);
      if (patch.backdropSpeed !== undefined) setBackdropSpeed(patch.backdropSpeed);
      if (patch.backdropInteractive !== undefined) setBackdropInteractive(patch.backdropInteractive);
      if (patch.matrixEnabled !== undefined) setMatrixEnabled(patch.matrixEnabled);
      if (patch.matrixOpacity !== undefined) setMatrixOpacity(patch.matrixOpacity);

      persistConfigPatch(patch);
    },
    [persistConfigPatch]
  );

  const handleSaveSettings = (settings: {
    usuario: string;
    senha: string;
    lunchDurationMinutes: number;
    useSimulation: boolean;
    themeColor: ThemeColor;
    customAccentHex: string;
    isDarkMode: boolean;
    backgroundStyle: BackgroundStyle;
    clockStyle: ClockStyle;
    surfaceStyle: SurfaceStyle;
    radiusStyle: RadiusStyle;
    backdropSpeed: BackdropSpeed;
    backdropInteractive: boolean;
    matrixEnabled: boolean;
    matrixOpacity: number;
    alarmSoundId: AlarmSoundId;
    workSchedule: WorkScheduleConfig;
    humanMode: boolean;
    autoVisibility: AutoVisibility;
  }) => {
    setVisualPreview(null);
    setUsuario(settings.usuario);
    setSenha(settings.senha);
    setLunchDurationMinutes(settings.lunchDurationMinutes);
    setUseSimulation(settings.useSimulation);
    setHumanMode(settings.humanMode);
    setAutoVisibility(settings.autoVisibility);
    setThemeColor(settings.themeColor);
    setCustomAccentHex(settings.customAccentHex);
    setIsDarkMode(settings.isDarkMode);
    setBackgroundStyle(settings.backgroundStyle);
    setClockStyle(settings.clockStyle);
    setSurfaceStyle(settings.surfaceStyle);
    setRadiusStyle(settings.radiusStyle);
    setBackdropSpeed(settings.backdropSpeed);
    setBackdropInteractive(settings.backdropInteractive);
    setMatrixEnabled(settings.matrixEnabled);
    setMatrixOpacity(settings.matrixOpacity);
    setAlarmSoundIdState(settings.alarmSoundId);
    setAlarmSound(settings.alarmSoundId);
    setWorkSchedule(settings.workSchedule);

    localStorage.setItem('pontofacil_human_mode', String(settings.humanMode));
    localStorage.setItem('pontofacil_auto_visibility', settings.autoVisibility);
    const savedCreds = { usuario: settings.usuario, senha: settings.senha };
    credentialsRef.current = savedCreds;
    localStorage.setItem(STORAGE_KEYS.CREDS, JSON.stringify(savedCreds));
    void savePortalCredsToVaultCookie(savedCreds);
    persistConfigPatch({
      lunchDurationMinutes: settings.lunchDurationMinutes,
      useSimulation: settings.useSimulation,
      themeColor: settings.themeColor,
      customAccentHex: settings.customAccentHex,
      isDarkMode: settings.isDarkMode,
      backgroundStyle: settings.backgroundStyle,
      clockStyle: settings.clockStyle,
      surfaceStyle: settings.surfaceStyle,
      radiusStyle: settings.radiusStyle,
      backdropSpeed: settings.backdropSpeed,
      backdropInteractive: settings.backdropInteractive,
      autoVisibility: settings.autoVisibility,
      matrixEnabled: settings.matrixEnabled,
      matrixOpacity: settings.matrixOpacity,
      alarmSoundId: settings.alarmSoundId,
      workSchedule: settings.workSchedule,
    });
  };

  const handleClearHistory = () => {
    const prevPunches = punches;
    setPunches([]);
    localStorage.removeItem(STORAGE_KEYS.HISTORY);
    if (firebaseUser?.emailVerified) {
      for (const p of prevPunches) {
        void deletePunchFromFirestore(firebaseUser.uid, p.id).catch((err) => {
          setFirebaseError(err instanceof Error ? err.message : String(err));
        });
      }
    }
  };

  const handleDeletePunch = (id: string) => {
    const updated = punches.filter((p) => p.id !== id);
    setPunches(updated);
    localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(updated));
    if (firebaseUser?.emailVerified) {
      remotePunchIdsRef.current.delete(sanitizeFirestoreDocId(id, 'punch'));
      void deletePunchFromFirestore(firebaseUser.uid, id).catch((err) => {
        setFirebaseError(err instanceof Error ? err.message : String(err));
      });
    }
  };

  const handleClearSimulated = () => {
    const removed = punches.filter((p) => p.status === 'simulado');
    const updated = punches.filter((p) => p.status !== 'simulado');
    setPunches(updated);
    localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(updated));
    if (firebaseUser?.emailVerified) {
      for (const p of removed) {
        remotePunchIdsRef.current.delete(sanitizeFirestoreDocId(p.id, 'punch'));
        void deletePunchFromFirestore(firebaseUser.uid, p.id).catch((err) => {
          setFirebaseError(err instanceof Error ? err.message : String(err));
        });
      }
    }
  };

  const handleChangeExecutionOption = (nextHuman: boolean, nextVis: AutoVisibility) => {
    setHumanMode(nextHuman);
    setAutoVisibility(nextVis);
    localStorage.setItem('pontofacil_human_mode', String(nextHuman));
    localStorage.setItem('pontofacil_auto_visibility', nextVis);
    persistConfigPatch({ autoVisibility: nextVis });
  };

  const handleAddManualPunch = (punch: Omit<PunchRecord, 'id'>) => {
    const newRecord: PunchRecord = { ...punch, id: `manual-${Date.now()}` };
    const updated = [newRecord, ...punches];
    setPunches(updated);
    localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(updated));
    if (
      lunchActive &&
      (punch.type === 'almoco_volta' ||
        (punch.rawDate === todayRawStr && todayPunches.length >= 2))
    ) {
      stopAlarmLoop();
      stopLunchBackgroundKeepAlive();
      setShowAlarmModal(false);
      setLunchActive(false);
      setLunchStartEpoch(null);
      setLunchTargetEpoch(null);
      clearMobileLunchNotification();
      void cancelServerLunchPush();
      cancelAndroidNativeLunchAlarm();
      localStorage.removeItem(STORAGE_KEYS.ACTIVE_LUNCH);
    }
    if (firebaseUser?.emailVerified) {
      void upsertPunchToFirestore(firebaseUser.uid, newRecord).catch((err) => {
        setFirebaseError(err instanceof Error ? err.message : String(err));
      });
    }
  };

  const handleUpdateSchedule = (newSchedule: WorkScheduleConfig) => {
    setWorkSchedule(newSchedule);
    persistConfigPatch({ workSchedule: newSchedule });
  };

  const handleUpdateBancoBaseline = (nextBaseline: BancoDeHorasBaselineConfig) => {
    setBancoBaseline(nextBaseline);
    persistConfigPatch({ bancoBaseline: nextBaseline });
    showTimedToast('Medição inicial e data de corte do Banco de Horas atualizadas!');
  };

  const handleExportBackup = () => {
    const backup = buildExportBackupPayload({
      punches,
      workSchedule,
      bancoBaseline,
      visual: currentVisualConfig,
      settings: {
        lunchDurationMinutes,
        useSimulation,
        humanMode,
        autoVisibility,
        alarmSoundId,
        privacyMode,
        widgetPinned,
      },
    });
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `pontofacil_dados_${formatLocalRawDate(new Date())}.json`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showTimedToast('Arquivo .json completo exportado com sucesso!');
  };

  const handleImportBackup = (file: File, mode: BackupImportMode = 'merge') => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = parseAndMergeBackupPayload(String(reader.result || ''), punches, mode);
      if (!result.valid) {
        showTimedToast(
          result.error || 'Arquivo .json inválido. Selecione um arquivo exportado pelo PontoFácil.'
        );
        return;
      }

      setPunches(result.punches);
      localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(result.punches));

      if (result.workSchedule) {
        setWorkSchedule(result.workSchedule);
        persistConfigPatch({ workSchedule: result.workSchedule });
      }
      if (result.bancoBaseline) {
        setBancoBaseline(result.bancoBaseline);
        persistConfigPatch({ bancoBaseline: result.bancoBaseline });
      }
      if (result.visual) {
        handleUpdateVisual(result.visual);
      }
      if (result.settings) {
        const s = result.settings;
        if (typeof s.lunchDurationMinutes === 'number') {
          setLunchDurationMinutes(s.lunchDurationMinutes);
          persistConfigPatch({ lunchDurationMinutes: s.lunchDurationMinutes });
        }
        if (typeof s.useSimulation === 'boolean') {
          setUseSimulation(s.useSimulation);
          persistConfigPatch({ useSimulation: s.useSimulation });
        }
        if (typeof s.humanMode === 'boolean') {
          setHumanMode(s.humanMode);
          localStorage.setItem('pontofacil_human_mode', String(s.humanMode));
        }
        if (s.autoVisibility === 'visible' || s.autoVisibility === 'background') {
          setAutoVisibility(s.autoVisibility);
          localStorage.setItem('pontofacil_auto_visibility', s.autoVisibility);
          persistConfigPatch({ autoVisibility: s.autoVisibility });
        }
        if (s.alarmSoundId) {
          setAlarmSoundIdState(s.alarmSoundId);
          setAlarmSound(s.alarmSoundId);
          persistConfigPatch({ alarmSoundId: s.alarmSoundId });
        }
        if (typeof s.privacyMode === 'boolean') {
          setPrivacyMode(s.privacyMode);
          persistConfigPatch({ privacyMode: s.privacyMode });
        }
        if (typeof s.widgetPinned === 'boolean') {
          setWidgetPinned(s.widgetPinned);
          persistConfigPatch({ widgetPinned: s.widgetPinned });
        }
      }

      if (mode === 'replace') {
        showTimedToast(
          `Arquivo .json restaurado (${result.addedCount} batidas e configurações aplicadas)!`
        );
      } else {
        showTimedToast(
          `Importação .json concluída: +${result.addedCount} batida(s) importada(s)${
            result.skippedDuplicates > 0 ? `, ${result.skippedDuplicates} duplicada(s) ignorada(s)` : ''
          }!`
        );
      }
    };
    reader.readAsText(file);
  };

  const buildCurrentUserSettingsSyncInput = useCallback(
    () => ({
      workSchedule,
      bancoBaseline,
      autoLunchReturnEnabled: autoPunchConfig.autoLunchReturnEnabled,
      autoLunchReturnMode: autoPunchConfig.autoLunchReturnMode,
      overlayReminderConfig,
      themeColor,
      isDarkMode,
    }),
    [
      workSchedule,
      bancoBaseline,
      autoPunchConfig.autoLunchReturnEnabled,
      autoPunchConfig.autoLunchReturnMode,
      overlayReminderConfig,
      themeColor,
      isDarkMode,
    ]
  );

  const handleFirebaseSignIn = useCallback(async () => {
    setFirebaseError(null);
    setFirebaseSyncStatus('syncing');
    try {
      const user = await signInWithGooglePopup();
      if (!user.emailVerified) {
        setFirebaseError('Sua conta Google precisa estar com o e-mail verificado.');
        setFirebaseSyncStatus('error');
        return;
      }
      showTimedToast(`☁️ Conectado ao Firebase como ${user.displayName || user.email}!`);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setFirebaseSyncStatus('idle');
        return;
      }
      setFirebaseError(formatFirebaseAuthErrorMessage(err));
      setFirebaseSyncStatus('error');
    }
  }, [showTimedToast]);

  const handleFirebaseSignOut = useCallback(async () => {
    try {
      await signOutFirebase();
      remotePunchIdsRef.current.clear();
      remoteJobIdsRef.current.clear();
      setFirebaseSyncStatus('idle');
      setFirebaseError(null);
      showTimedToast('Desconectado do Firebase.');
    } catch (err: unknown) {
      setFirebaseError(err instanceof Error ? err.message : 'Erro ao sair da conta.');
    }
  }, [showTimedToast]);

  const handleFirebaseSyncNow = useCallback(async () => {
    if (!firebaseUser?.emailVerified) return;
    setFirebaseSyncStatus('syncing');
    setFirebaseError(null);
    try {
      await ensureUserRootDocuments({
        uid: firebaseUser.uid,
        email: firebaseUser.email,
        displayName: firebaseUser.displayName,
        portalUser: usuario,
        settings: buildCurrentUserSettingsSyncInput(),
      });
      await syncPunchesBatchToFirestore(firebaseUser.uid, punchesRef.current);
      for (const job of autoPunchConfig.scheduledJobs) {
        await upsertScheduledJobToFirestore(firebaseUser.uid, job);
      }
      setFirebaseSyncStatus('synced');
      setFirebaseLastSyncAt(Date.now());
      showTimedToast('✅ Dados sincronizados com o Firebase Firestore!');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/permission|insufficient/i.test(msg)) {
        setFirestoreAsyncError(err instanceof Error ? err : new Error(msg));
        return;
      }
      setFirebaseError(msg);
      setFirebaseSyncStatus('error');
    }
  }, [
    firebaseUser,
    usuario,
    buildCurrentUserSettingsSyncInput,
    autoPunchConfig.scheduledJobs,
    showTimedToast,
  ]);

  // Listen to Firebase Auth state & wire real-time Firestore listeners when authenticated
  useEffect(() => {
    let unsubFirestore: (() => void) | null = null;
    let cancelled = false;

    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      if (unsubFirestore) {
        unsubFirestore();
        unsubFirestore = null;
      }
      setFirebaseUser(user);
      setFirebaseAuthReady(true);

      if (!user || !user.emailVerified) {
        remotePunchIdsRef.current.clear();
        remoteJobIdsRef.current.clear();
        setFirebaseSyncStatus('idle');
        return;
      }

      setFirebaseSyncStatus('syncing');
      setFirebaseError(null);
      try {
        await ensureUserRootDocuments({
          uid: user.uid,
          email: user.email,
          displayName: user.displayName,
          portalUser: usuario,
          settings: buildCurrentUserSettingsSyncInput(),
        });
        await syncPunchesBatchToFirestore(user.uid, punchesRef.current);
        for (const job of autoPunchConfig.scheduledJobs) {
          await upsertScheduledJobToFirestore(user.uid, job);
        }
        if (cancelled) return;

        unsubFirestore = subscribeUserFirestoreData({
          uid: user.uid,
          onSettings: (remoteSettings) => {
            applyingRemoteFirestoreRef.current = true;
            if (remoteSettings.workSchedule) {
              setWorkSchedule(remoteSettings.workSchedule);
              persistConfigPatch({ workSchedule: remoteSettings.workSchedule });
            }
            if (remoteSettings.bancoBaseline) {
              setBancoBaseline(remoteSettings.bancoBaseline);
              persistConfigPatch({ bancoBaseline: remoteSettings.bancoBaseline });
            }
            setFirebaseSyncStatus('synced');
            setFirebaseLastSyncAt(Date.now());
            setTimeout(() => {
              applyingRemoteFirestoreRef.current = false;
            }, 50);
          },
          onPunches: (remotePunches) => {
            remotePunchIdsRef.current = new Set(
              remotePunches.map((p) => sanitizeFirestoreDocId(p.id, 'punch'))
            );
            setPunches((prev) => {
              const merged = mergeRemotePunchesWithLocal(prev, remotePunches);
              localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(merged));
              return merged;
            });
            setFirebaseSyncStatus('synced');
            setFirebaseLastSyncAt(Date.now());
          },
          onJobs: (remoteJobs) => {
            remoteJobIdsRef.current = new Set(
              remoteJobs.map((j) => sanitizeFirestoreDocId(j.id, 'job'))
            );
            setAutoPunchConfig((prev) => {
              const mergedJobs = mergeRemoteJobsWithLocal(prev.scheduledJobs, remoteJobs);
              const nextCfg = { ...prev, scheduledJobs: mergedJobs };
              persistConfigPatch({ autoPunchConfig: nextCfg });
              return nextCfg;
            });
            setFirebaseSyncStatus('synced');
            setFirebaseLastSyncAt(Date.now());
          },
          onError: (err) => {
            setFirestoreAsyncError(err);
          },
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/permission|insufficient/i.test(msg)) {
          setFirestoreAsyncError(err instanceof Error ? err : new Error(msg));
          return;
        }
        setFirebaseError(msg);
        setFirebaseSyncStatus('error');
      }
    });

    return () => {
      cancelled = true;
      unsubAuth();
      if (unsubFirestore) unsubFirestore();
    };
  }, []);

  // Automatically push newly created local punches to Firestore when signed in
  useEffect(() => {
    if (!firebaseUser?.emailVerified) return;
    const unpushed = punches.filter(
      (p) => !remotePunchIdsRef.current.has(sanitizeFirestoreDocId(p.id, 'punch'))
    );
    if (unpushed.length === 0) return;

    for (const punch of unpushed) {
      const safeId = sanitizeFirestoreDocId(punch.id, 'punch');
      remotePunchIdsRef.current.add(safeId);
      void upsertPunchToFirestore(firebaseUser.uid, punch)
        .then(() => {
          setFirebaseSyncStatus('synced');
          setFirebaseLastSyncAt(Date.now());
        })
        .catch((err: unknown) => {
          remotePunchIdsRef.current.delete(safeId);
          const msg = err instanceof Error ? err.message : String(err);
          setFirebaseError(msg);
          setFirebaseSyncStatus('error');
        });
    }
  }, [punches, firebaseUser]);

  // Automatically sync scheduled jobs & settings diffs to Firestore when signed in
  useEffect(() => {
    if (!firebaseUser?.emailVerified || applyingRemoteFirestoreRef.current) return;

    const currentJobIds = new Set(
      autoPunchConfig.scheduledJobs.map((j) => sanitizeFirestoreDocId(j.id, 'job'))
    );
    for (const prevId of Array.from(remoteJobIdsRef.current)) {
      if (!currentJobIds.has(prevId)) {
        remoteJobIdsRef.current.delete(prevId);
        void deleteScheduledJobFromFirestore(firebaseUser.uid, prevId).catch(() => {});
      }
    }
    for (const job of autoPunchConfig.scheduledJobs) {
      const safeId = sanitizeFirestoreDocId(job.id, 'job');
      remoteJobIdsRef.current.add(safeId);
      void upsertScheduledJobToFirestore(firebaseUser.uid, job).catch(() => {});
    }

    const timer = setTimeout(() => {
      void syncSettingsToFirestore(firebaseUser.uid, buildCurrentUserSettingsSyncInput())
        .then(() => {
          setFirebaseSyncStatus('synced');
          setFirebaseLastSyncAt(Date.now());
        })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          setFirebaseError(msg);
          setFirebaseSyncStatus('error');
        });
    }, 500);

    return () => clearTimeout(timer);
  }, [firebaseUser, autoPunchConfig.scheduledJobs, buildCurrentUserSettingsSyncInput]);

  const handleSyncPunchesFromPortal = useCallback(
    (portalPunches: string[]) => {
      const normalized = normalizePortalMarcacoes(portalPunches);
      if (normalized.length === 0) return;

      lastPunchSuccessEpochRef.current = Date.now();
      setPunchError(null);
      if (lunchActive && normalized.length >= 3) {
        stopAlarmLoop();
        stopLunchBackgroundKeepAlive();
        setShowAlarmModal(false);
        setLunchActive(false);
        setLunchStartEpoch(null);
        setLunchTargetEpoch(null);
        clearMobileLunchNotification();
        void cancelServerLunchPush();
        cancelAndroidNativeLunchAlarm();
        localStorage.removeItem(STORAGE_KEYS.ACTIVE_LUNCH);
      }
      const todayRaw = formatLocalRawDate(currentDate);
      setPunches((prev) => {
        const todayExistingTimes = new Set(
          prev
            .filter((p) => {
              if (p.id === 'mock-1' || p.id === 'mock-2') return false;
              if (p.rawDate) return p.rawDate === todayRaw;
              if (p.dateStr) return p.dateStr.trim().toLowerCase() === currentDateStr.trim().toLowerCase();
              return false;
            })
            .map((p) => p.shortTime || p.time.slice(0, 5))
        );

        const toAdd: PunchRecord[] = [];
        normalized.forEach((item, index) => {
          if (!todayExistingTimes.has(item.shortTime)) {
            toAdd.push({
              id: `punch-portal-sync-${Date.now()}-${index}`,
              time: item.time,
              shortTime: item.shortTime,
              dateStr: currentDateStr,
              rawDate: todayRaw,
              isLunch: item.isLunch,
              type: item.type,
              status: 'confirmado',
              note: 'Sincronizado do Portal Nossa Gente',
            });
          }
        });

        if (toAdd.length === 0) return prev;
        const updated = [...toAdd.reverse(), ...prev];
        localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(updated));
        playPunchSuccessSound();
        return updated;
      });
    },
    [currentDate, currentDateStr, lunchActive]
  );

  const handleConfirmPunchFromX = useCallback(
    (
      punchDate: Date,
      options?:
        | boolean
        | {
            isAuto?: boolean;
            isSimulated?: boolean;
            portalPunches?: string[];
            skipLunchPrompt?: boolean;
            customNote?: string;
          }
    ) => {
      setShowPortalInteractive(false);
      lastPunchSuccessEpochRef.current = Math.max(Date.now(), punchDate.getTime());
      setPunchError(null);
      const isSimulated = typeof options === 'boolean' ? options : Boolean(options?.isSimulated);
      const isAuto = typeof options === 'object' ? Boolean(options?.isAuto) : false;
      const wasLunchActive = lunchActive;
      const skipLunchPrompt =
        typeof options === 'object'
          ? Boolean(options?.skipLunchPrompt) || skipNextLunchPromptRef.current
          : skipNextLunchPromptRef.current;
      skipNextLunchPromptRef.current = false;
      const customNote = typeof options === 'object' ? options?.customNote : undefined;
      const portalPunches =
        typeof options === 'object' && Array.isArray(options?.portalPunches)
          ? options.portalPunches
          : [];

      const recordedTime = formatTime(punchDate);
      const shortT = formatShortTime(punchDate);
      const todayRaw = formatLocalRawDate(punchDate);
      const dateStr = formatDateBrazilian(punchDate);

      if (wasLunchActive) {
        stopAlarmLoop();
        stopLunchBackgroundKeepAlive();
        setShowAlarmModal(false);
        setLunchActive(false);
        setLunchStartEpoch(null);
        setLunchTargetEpoch(null);
        clearMobileLunchNotification();
        void cancelServerLunchPush();
        cancelAndroidNativeLunchAlarm();
        localStorage.removeItem(STORAGE_KEYS.ACTIVE_LUNCH);
        showTimedToast('🍽️ Retorno do almoço registrado — sobreposição encerrada e carga recalculada!');
      }

      setPunches((prev) => {
        const existingToday = prev.filter((p) => {
          if (p.id === 'mock-1' || p.id === 'mock-2') return false;
          if (p.rawDate) return p.rawDate === todayRaw;
          if (p.dateStr) return p.dateStr.trim().toLowerCase() === dateStr.trim().toLowerCase();
          return false;
        });
        const existingTimes = new Set(existingToday.map((p) => p.shortTime || p.time.slice(0, 5)));

        const normalizedPortal = normalizePortalMarcacoes(portalPunches);
        const extraFromPortal: PunchRecord[] = [];
        normalizedPortal.forEach((item, idx) => {
          if (item.shortTime !== shortT && !existingTimes.has(item.shortTime)) {
            extraFromPortal.push({
              id: `punch-portal-sync-${punchDate.getTime()}-${idx}`,
              time: item.time,
              shortTime: item.shortTime,
              dateStr,
              rawDate: todayRaw,
              isLunch: item.isLunch,
              type: item.type,
              status: 'confirmado',
              note: 'Sincronizado do Portal Nossa Gente',
            });
          }
        });

        const countBefore = existingToday.length + extraFromPortal.length;
        let punchType: 'entrada' | 'almoco_ida' | 'almoco_volta' | 'saida' = 'entrada';
        if (countBefore === 1) punchType = 'almoco_ida';
        else if (countBefore === 2) punchType = 'almoco_volta';
        else if (countBefore >= 3) punchType = 'saida';

        const newRecord: PunchRecord = {
          id: `punch-${punchDate.getTime()}`,
          time: recordedTime,
          shortTime: shortT,
          dateStr,
          rawDate: todayRaw,
          isLunch: punchType === 'almoco_ida',
          type: punchType,
          status: isSimulated ? 'simulado' : 'confirmado',
          note:
            customNote ||
            (isSimulated
              ? 'Simulação de teste'
              : isAuto
                ? 'Batido automaticamente no Portal Nossa Gente (Marcar ponto + Sim)'
                : 'Gravado via confirmação no ✕ da tela oficial'),
        };

        const updated = [newRecord, ...extraFromPortal, ...prev];
        localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(updated));
        return updated;
      });

      if (activeScheduledJobRef.current) {
        const activeMeta = activeScheduledJobRef.current;
        activeScheduledJobRef.current = null;
        if (usuario && typeof navigator !== 'undefined' && navigator.onLine) {
          const nextEpoch =
            activeMeta.recurrence === 'daily'
              ? computeNextScheduledEpoch(activeMeta.targetTime, punchDate, todayRaw).targetEpoch
              : undefined;
          void fetch(
            buildCloudApiUrl('/api/auto-punch/mark-executed', autoPunchConfig.cloudServerUrl),
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                usuario,
                jobId: activeMeta.jobId,
                nextTargetEpoch: nextEpoch,
              }),
            }
          ).catch(() => undefined);
        }
      }

      playPunchSuccessSound();
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate([45, 35, 70]);
        }
      } catch {}
      setLastPunchTime(recordedTime);
      setLastPunchEpoch(punchDate.getTime());
      if (!skipLunchPrompt && !wasLunchActive) {
        setShowLunchPrompt(true);
      }
    },
    [usuario, autoPunchConfig.cloudServerUrl, lunchActive, showTimedToast]
  );

  const handleInitiatePunch = useCallback(
    async (modeOverride?: 'real' | 'simulado' | 'teste_conexao_portal') => {
      let activeUser = usuario || credentialsRef.current.usuario;
      let activePass = senha || credentialsRef.current.senha;
      if (!activeUser || !activePass) {
        const storedNow = readLocalStoredCreds();
        if (storedNow) {
          activeUser = storedNow.usuario;
          activePass = storedNow.senha;
          credentialsRef.current = storedNow;
          setUsuario(storedNow.usuario);
          setSenha(storedNow.senha);
          setIsConfigured(true);
        }
      }
      if (!activeUser || !activePass) {
        setShowFirstSetupModal(true);
        return;
      }

      stopAlarmLoop();
      setShowAlarmModal(false);

      const effectiveMode = modeOverride || (useSimulation ? 'simulado' : 'real');

      if (effectiveMode === 'simulado') {
        setIsPunching(true);
        setPunchError(null);
        setPunchProgressMessage('Simulando marcação de ponto de teste...');
        setTimeout(() => {
          setIsPunching(false);
          setPunchProgressMessage('');
          handleConfirmPunchFromX(new Date(), { isSimulated: true });
        }, 800);
        return;
      }

      if (effectiveMode === 'teste_conexao_portal') {
        setPortalFlowMode('test_connection');
        setShowPortalInteractive(true);
        return;
      }

      setPortalFlowMode(humanMode ? 'auto_punch' : 'manual_punch');
      setShowPortalInteractive(true);
    },
    [usuario, senha, useSimulation, humanMode, handleConfirmPunchFromX]
  );

  const handleInitiatePunchRef = useRef(handleInitiatePunch);
  handleInitiatePunchRef.current = handleInitiatePunch;

  const executeBackgroundOrInteractivePunch = useCallback(
    async (params: {
      mode: ScheduledPunchMode;
      kind: 'scheduled' | 'lunch_return';
      jobId: string;
      recurrence?: ScheduledPunchRecurrence;
      targetTime?: string;
      label?: string;
    }): Promise<{ success: boolean; error?: string; alreadyHandledByCloud?: boolean }> => {
      if (!usuario || !senha) {
        return { success: false, error: 'Credenciais do portal não configuradas.' };
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return { success: false, error: 'Dispositivo sem internet.' };
      }

      // Claim on cloud server first so client & cloud never punch twice
      try {
        const claimRes = await fetch(
          buildCloudApiUrl('/api/auto-punch/claim', autoPunchConfig.cloudServerUrl),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ usuario, jobId: params.jobId }),
          }
        );
        if (claimRes.ok) {
          const claimData = (await claimRes.json()) as { alreadyExecuted?: boolean };
          if (claimData.alreadyExecuted) {
            await pullCloudExecutionStatus();
            return { success: true, alreadyHandledByCloud: true };
          }
        }
      } catch {
        // Proceed locally if server unreachable
      }

      const skipPrompt = params.kind === 'lunch_return';
      const customNote =
        params.mode === 'simulado'
          ? params.kind === 'lunch_return'
            ? 'Retorno automático do almoço (Simulado)'
            : `Ponto programado (${params.label || params.targetTime || ''}) · Simulado`
          : params.kind === 'lunch_return'
            ? 'Retorno automático do almoço no Portal Nossa Gente'
            : `Ponto programado automaticamente (${params.label || params.targetTime || ''})`;

      if (params.mode === 'simulado') {
        const now = new Date();
        handleConfirmPunchFromX(now, {
          isSimulated: true,
          isAuto: true,
          skipLunchPrompt: skipPrompt,
          customNote,
        });
        void fetch(
          buildCloudApiUrl('/api/auto-punch/mark-executed', autoPunchConfig.cloudServerUrl),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              usuario,
              jobId: params.jobId,
              nextTargetEpoch:
                params.recurrence === 'daily' && params.targetTime
                  ? computeNextScheduledEpoch(
                      params.targetTime,
                      now,
                      formatLocalRawDate(now)
                    ).targetEpoch
                  : undefined,
            }),
          }
        ).catch(() => undefined);
        showTimedToast(
          skipPrompt
            ? '🤖 Retorno automático do almoço (simulado) registrado!'
            : `🤖 Ponto programado (${params.targetTime || ''}) simulado com sucesso!`
        );
        return { success: true };
      }

      // Real online punch: silent API execution when Auto 2º Plano or tab hidden; visible portal modal when Auto Ao Vivo & visible
      const shouldRunSilentServer =
        autoVisibility === 'background' ||
        (typeof document !== 'undefined' && document.visibilityState !== 'visible');

      if (shouldRunSilentServer) {
        setIsPunching(true);
        setPunchError(null);
        setPunchProgressMessage(
          skipPrompt
            ? 'Registrando retorno automático do almoço no Portal Nossa Gente...'
            : `Registrando ponto programado (${params.targetTime || ''}) automaticamente...`
        );
        try {
          const timeZone =
            Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo';
          const res = await fetch(
            buildCloudApiUrl('/api/auto-punch/run-now', autoPunchConfig.cloudServerUrl),
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                usuario,
                senha,
                mode: 'real',
                timeZone,
                timezoneOffsetMinutes: new Date().getTimezoneOffset(),
              }),
            }
          );
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            error?: string;
            portalPunches?: string[];
          };
          setIsPunching(false);
          setPunchProgressMessage('');

          if (res.ok && data.ok) {
            const now = new Date();
            handleConfirmPunchFromX(now, {
              isAuto: true,
              isSimulated: false,
              portalPunches: data.portalPunches,
              skipLunchPrompt: skipPrompt,
              customNote,
            });
            void fetch(
              buildCloudApiUrl('/api/auto-punch/mark-executed', autoPunchConfig.cloudServerUrl),
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  usuario,
                  jobId: params.jobId,
                  nextTargetEpoch:
                    params.recurrence === 'daily' && params.targetTime
                      ? computeNextScheduledEpoch(
                          params.targetTime,
                          now,
                          formatLocalRawDate(now)
                        ).targetEpoch
                      : undefined,
                }),
              }
            ).catch(() => undefined);

            showTimedToast(
              skipPrompt
                ? '✅ Retorno do almoço batido automaticamente no Portal!'
                : `✅ Ponto programado das ${params.targetTime || ''} batido automaticamente!`
            );
            if (!companionHandlingNotificationsRef.current) {
              triggerSystemNotification(
                '✅ Ponto Automático Confirmado!',
                skipPrompt
                  ? 'Seu retorno do almoço foi registrado no Portal Nossa Gente.'
                  : `Horário ${params.targetTime || ''} registrado no Portal Nossa Gente.`
              );
            }
            return { success: true };
          }

          setPunchError(
            data.error || 'Falha no envio automático em 2º plano. Abrindo portal para concluir...'
          );
        } catch (err) {
          setIsPunching(false);
          setPunchProgressMessage('');
          setPunchError(
            err instanceof Error ? err.message : 'Erro de rede ao bater ponto automático.'
          );
        }
      }

      // Live visible mode or fallback: open interactive portal automation modal
      skipNextLunchPromptRef.current = skipPrompt;
      activeScheduledJobRef.current = {
        jobId: params.jobId,
        recurrence: params.recurrence || 'once',
        targetTime: params.targetTime || '',
      };
      setPortalFlowMode('auto_punch');
      setShowPortalInteractive(true);
      return { success: true };
    },
    [
      usuario,
      senha,
      autoVisibility,
      handleConfirmPunchFromX,
      pullCloudExecutionStatus,
      showTimedToast,
    ]
  );

  executeAutoLunchReturnRef.current = async () => {
    if (autoLunchReturnInFlightRef.current) return;
    autoLunchReturnInFlightRef.current = true;
    try {
      stopAlarmLoop();
      stopLunchBackgroundKeepAlive();
      setShowAlarmModal(false);
      clearMobileLunchNotification();
      void cancelServerLunchPush();
      cancelAndroidNativeLunchAlarm();

      await executeBackgroundOrInteractivePunch({
        mode: autoPunchConfig.autoLunchReturnMode || (useSimulation ? 'simulado' : 'real'),
        kind: 'lunch_return',
        jobId: 'lunch-auto-return',
        label: 'Retorno do Almoço',
      });
    } finally {
      autoLunchReturnInFlightRef.current = false;
    }
  };

  // 1-Second Scheduler Ticker for Programmed Punch Jobs + Offline Catch-Up
  useEffect(() => {
    const enabledPending = autoPunchConfig.scheduledJobs.filter(
      (j) => j.enabled && j.status === 'pending'
    );
    if (enabledPending.length === 0) return;

    const tick = () => {
      const now = Date.now();
      const online = typeof navigator === 'undefined' ? true : navigator.onLine;

      // Wait for initial cloud status reconciliation when online so cloud-executed jobs
      // are never prematurely marked failed or re-fired locally on reopen.
      if (online && !initialCloudPullDoneRef.current) return;

      let expiredChanges = false;
      const checkedJobs = autoPunchConfig.scheduledJobs.map((job) => {
        if (isScheduledJobExpired(job, now)) {
          expiredChanges = true;
          if (job.recurrence === 'daily') {
            return advanceJobAfterExecution(
              job,
              new Date(now),
              false,
              'Horário anterior expirou offline — reagendado para amanhã'
            );
          }
          return {
            ...job,
            enabled: false,
            status: 'failed' as const,
            lastError: 'Sem internet durante a janela de 5 min após o horário programado.',
          };
        }
        return job;
      });

      if (expiredChanges) {
        const nextCfg = { ...autoPunchConfig, scheduledJobs: checkedJobs };
        setAutoPunchConfig(nextCfg);
        persistConfigPatch({ autoPunchConfig: nextCfg });
        void syncAutoPunchToServer(nextCfg);
        return;
      }

      if (!online) return;

      for (const job of autoPunchConfig.scheduledJobs) {
        if (runningJobIdsRef.current.has(job.id)) continue;
        if (!shouldTriggerScheduledJob(job, now)) continue;

        runningJobIdsRef.current.add(job.id);
        void executeBackgroundOrInteractivePunch({
          mode: job.punchMode,
          kind: 'scheduled',
          jobId: job.id,
          recurrence: job.recurrence,
          targetTime: job.targetTime,
          label: job.label,
        })
          .then((res) => {
            setAutoPunchConfig((prev) => {
              const nextJobs = prev.scheduledJobs.map((item) =>
                item.id === job.id
                  ? advanceJobAfterExecution(item, new Date(), res.success, res.error)
                  : item
              );
              const nextCfg = { ...prev, scheduledJobs: nextJobs };
              persistConfigPatch({ autoPunchConfig: nextCfg });
              void syncAutoPunchToServer(nextCfg);
              return nextCfg;
            });
          })
          .finally(() => {
            runningJobIdsRef.current.delete(job.id);
          });
      }
    };

    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [
    autoPunchConfig,
    executeBackgroundOrInteractivePunch,
    persistConfigPatch,
    syncAutoPunchToServer,
  ]);

  // Periodic cloud reconciliation (probes backend on mount & pulls server-executed offline punches every 15s)
  useEffect(() => {
    void pullCloudExecutionStatus();
    if (!isConfigured) return;
    const hasPendingCloud =
      autoPunchConfig.scheduledJobs.some((j) => j.enabled) ||
      (lunchActive && autoPunchConfig.autoLunchReturnEnabled);
    if (!hasPendingCloud) return;
    const poll = setInterval(() => {
      void pullCloudExecutionStatus();
    }, 15000);
    return () => clearInterval(poll);
  }, [
    isConfigured,
    autoPunchConfig.scheduledJobs,
    autoPunchConfig.autoLunchReturnEnabled,
    lunchActive,
    pullCloudExecutionStatus,
  ]);

  // Auto-sync schedules to cloud only after initial reconciliation and never for already-expired jobs
  useEffect(() => {
    if (!isConfigured || !initialCloudPullDoneRef.current) return;
    const now = Date.now();
    const hasSomethingToArm =
      autoPunchConfig.scheduledJobs.some(
        (j) => j.enabled && j.status === 'pending' && !isScheduledJobExpired(j, now)
      ) ||
      (lunchActive && autoPunchConfig.autoLunchReturnEnabled);
    if (hasSomethingToArm) {
      void syncAutoPunchToServer();
    }
  }, [
    isConfigured,
    autoPunchConfig.scheduledJobs,
    autoPunchConfig.autoLunchReturnEnabled,
    autoPunchConfig.autoLunchReturnMode,
    lunchActive,
    lunchTargetEpoch,
    syncAutoPunchToServer,
  ]);

  const handleTestPortalConnection = async (options?: {
    credentials?: { usuario: string; senha: string };
    forceHuman?: boolean;
  }) => {
    const targetUser = options?.credentials?.usuario ?? usuario;
    const targetPass = options?.credentials?.senha ?? senha;
    if (!targetUser || !targetPass) {
      setShowFirstSetupModal(true);
      return;
    }
    setShowTestModal(false);
    setPortalFlowMode('test_connection');
    setShowPortalInteractive(true);
  };

  const handleUpdateCredentialsAndRetry = (newUsuario: string, newSenha: string) => {
    handleSaveCredentials({ usuario: newUsuario, senha: newSenha });
    handleTestPortalConnection({ credentials: { usuario: newUsuario, senha: newSenha } });
  };

  const handleVerifyPunchesToday = async () => {
    if (!usuario || !senha) {
      setShowFirstSetupModal(true);
      return;
    }

    if (useSimulation) {
      setIsVerifyingPunches(true);
      setPunchProgressMessage('Consultando batidas simuladas...');
      try {
        const response = await fetch('/api/ponto/marcar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ usuario, senha, mode: 'verificar_pontos_simulado' }),
        });
        const data = await response.json();
        if (data.success && Array.isArray(data.punchesFound)) {
          handleSyncPunchesFromPortal(data.punchesFound.map((p: { shortTime: string }) => p.shortTime));
          setPortalTestResult({ success: true, message: data.message, isDryRun: true });
          setShowTestModal(true);
        }
      } finally {
        setIsVerifyingPunches(false);
        setPunchProgressMessage('');
      }
      return;
    }

    setPortalFlowMode('verify_punches');
    setShowPortalInteractive(true);
  };

  // Deep link action (?action=bater_ponto) runs once on mount using latest credentialsRef / vault restore
  const deepLinkHandledRef = useRef(false);
  useEffect(() => {
    if (deepLinkHandledRef.current) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('action') !== 'bater_ponto') return;

    deepLinkHandledRef.current = true;
    const fromSource = params.get('from') || '';
    window.history.replaceState({}, document.title, window.location.pathname);
    if (fromSource.startsWith('lunch')) {
      showTimedToast('⏰ App Companion solicitou o registro do retorno do almoço!');
    }

    let cancelled = false;
    const triggerPunchSafely = async () => {
      if (!credentialsRef.current.usuario || !credentialsRef.current.senha) {
        if (vaultRestorePromiseRef.current) {
          await vaultRestorePromiseRef.current;
        }
      }
      if (!cancelled) {
        void handleInitiatePunchRef.current();
      }
    };

    const timer = setTimeout(() => {
      void triggerPunchSafely();
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [showTimedToast]);

  // SW registration & messages
  useEffect(() => {
    registerServiceWorker();
    setNotificationPermission(getMobileNotificationStatus());

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const handleSwMessage = (event: MessageEvent) => {
        if (event.data?.action === 'bater_ponto') {
          void handleInitiatePunchRef.current();
        } else if (event.data?.action === 'abrir_widget') {
          setActiveTab('widget');
        } else if (event.data?.type === 'LUNCH_ALARM_FIRED') {
          setLunchActive(false);
          stopLunchBackgroundKeepAlive();
          localStorage.removeItem(STORAGE_KEYS.ACTIVE_LUNCH);
          if (autoPunchConfig.autoLunchReturnEnabled && !autoLunchReturnInFlightRef.current) {
            void executeAutoLunchReturnRef.current();
          } else {
            startAlarmLoop(alarmSoundId);
            setShowAlarmModal(true);
          }
        } else if (event.data?.type === 'AUTO_PUNCH_SERVER_SYNC') {
          void pullCloudExecutionStatus();
        } else if (event.data?.type === 'PUSH_SUBSCRIPTION_CHANGED') {
          void ensureWebPushSubscription(false);
        }
      };
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
      return () => {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      };
    }
  }, [
    alarmSoundId,
    autoPunchConfig.autoLunchReturnEnabled,
    pullCloudExecutionStatus,
  ]);

  const handleEnableMobileNotifications = async () => {
    unlockAudioEngine();
    const perm = await requestMobileNotificationPermission();
    setNotificationPermission(perm);
    if (perm === 'granted') {
      await ensureWebPushSubscription(false);
      if (lunchActive && lunchStartEpoch) {
        await startMobileLunchNotification(
          lunchStartEpoch,
          lunchDurationMinutes,
          expectedEndTimeStr,
          lunchTargetEpoch ?? undefined
        );
        if (lunchTargetEpoch) {
          void scheduleServerLunchPush(lunchTargetEpoch, lunchDurationMinutes, expectedEndTimeStr);
          scheduleAndroidNativeLunchAlarm(lunchTargetEpoch, expectedEndTimeStr);
        }
      }
      if (widgetPinned) {
        const payload = buildWidgetPayload(todayPunches, workSchedule, currentDate, privacyMode);
        await syncMobileTodayWidget(payload, true);
      }
    } else if (perm === 'denied') {
      setShowSettingsModal(true);
    }
  };

  const handleTogglePinWidget = async (pinned: boolean) => {
    unlockAudioEngine();
    if (pinned) {
      const perm =
        getMobileNotificationStatus() === 'granted'
          ? 'granted'
          : await requestMobileNotificationPermission();
      setNotificationPermission(perm);
      setWidgetPinned(true);
      persistConfigPatch({ widgetPinned: true });
      const payload = buildWidgetPayload(todayPunches, workSchedule, currentDate, privacyMode);
      await syncMobileTodayWidget(payload, perm === 'granted');
    } else {
      setWidgetPinned(false);
      persistConfigPatch({ widgetPinned: false });
      await clearMobileTodayWidget();
    }
  };

  const handleForceSyncWidget = async () => {
    const perm = getMobileNotificationStatus();
    setNotificationPermission(perm);
    const payload = buildWidgetPayload(todayPunches, workSchedule, currentDate, privacyMode);
    await syncMobileTodayWidget(payload, widgetPinned && perm === 'granted');
  };

  const handleOpenFloatingMiniWidget = async () => {
    setShowFloatingMiniWidget(true);
    syncAndroidOverlayStatus({
      workloadText: `Carga: ${overlaySnapshot.workloadStatusText}`,
      lunchText: `Almoço: ${overlaySnapshot.lunchStatusText}`,
      bankText: `Banco: ${overlaySnapshot.liveBankFormatted} (${overlaySnapshot.todayDeltaFormatted})`,
      workloadReached: overlaySnapshot.isWorkloadReached,
    });

    const pip = (window as unknown as {
      documentPictureInPicture?: { requestWindow: (opts: { width: number; height: number }) => Promise<Window> };
    }).documentPictureInPicture;

    if (pip && typeof pip.requestWindow === 'function') {
      try {
        const win = await pip.requestWindow({ width: 340, height: 245 });
        pipWindowRef.current = win;
        const doc = win.document;
        const payload = buildWidgetPayload(todayPunches, workSchedule, currentDate, privacyMode);

        doc.body.replaceChildren();
        doc.body.style.margin = '0';

        const root = doc.createElement('div');
        root.style.cssText =
          'padding:14px;font-family:system-ui,sans-serif;background:#0b0e14;color:#f8fafc;height:100vh;box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-between;gap:8px;';

        const topRow = doc.createElement('div');
        topRow.style.cssText = 'display:flex;justify-content:space-between;align-items:center;';
        const brand = doc.createElement('span');
        brand.style.cssText = 'font-size:10px;font-weight:800;letter-spacing:1px;color:#facc15;';
        brand.textContent = 'PONTOFÁCIL · SOBREPOSTO';
        const clock = doc.createElement('span');
        clock.id = 'pf-pip-clock';
        clock.style.cssText = 'font-family:monospace;font-size:16px;font-weight:800;';
        clock.textContent = privacyMode ? '••:••:••' : currentTime;
        topRow.append(brand, clock);

        const box = doc.createElement('div');
        box.style.cssText =
          'font-size:11px;background:rgba(255,255,255,0.06);padding:9px 10px;border-radius:10px;border:1px solid rgba(255,255,255,0.12);display:flex;flex-direction:column;gap:4px;';
        const wLine = doc.createElement('div');
        wLine.id = 'pf-pip-workload';
        wLine.style.cssText = 'font-weight:700;color:#f8fafc;';
        wLine.textContent = `Carga: ${overlaySnapshot.workloadStatusText}`;
        const lLine = doc.createElement('div');
        lLine.id = 'pf-pip-lunch';
        lLine.style.cssText = 'color:#cbd5e1;';
        lLine.textContent = `Almoço: ${overlaySnapshot.lunchStatusText}`;
        const bLine = doc.createElement('div');
        bLine.id = 'pf-pip-bank';
        bLine.style.cssText = 'font-family:monospace;font-weight:800;color:#34d399;';
        bLine.textContent = `Banco: ${overlaySnapshot.liveBankFormatted} (${overlaySnapshot.todayDeltaFormatted})`;
        box.append(wLine, lLine, bLine);

        const footRow = doc.createElement('div');
        footRow.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;';
        const statusSpan = doc.createElement('span');
        statusSpan.id = 'pf-pip-status';
        statusSpan.style.cssText = 'font-size:11px;color:#cbd5e1;';
        statusSpan.textContent = `Próx: ${payload.nextPunchLabel}`;
        const btn = doc.createElement('button');
        btn.id = 'pf-pip-btn';
        btn.style.cssText =
          'background:#facc15;color:#09090b;border:0;border-radius:8px;padding:7px 12px;font-weight:800;font-size:11px;cursor:pointer;';
        btn.textContent = 'Bater';
        btn.addEventListener('click', () => {
          window.focus();
          handleInitiatePunch();
        });
        footRow.append(statusSpan, btn);

        root.append(topRow, box, footRow);
        doc.body.appendChild(root);
      } catch {
        // In-app floating mini-widget already opened above
      }
    }
  };

  // Lunch handlers (100% preserved)
  const handleConfirmLunch = async () => {
    setShowLunchPrompt(false);
    unlockAudioEngine();

    if (getMobileNotificationStatus() === 'default') {
      const perm = await requestMobileNotificationPermission();
      setNotificationPermission(perm);
    }

    const now = Date.now();
    const punchEpoch =
      lastPunchEpoch && Math.abs(now - lastPunchEpoch) < 15 * 60 * 1000 ? lastPunchEpoch : now;
    const duration = lunchDurationMinutes;
    const { startMinuteEpoch, targetEpoch, expectedEndTimeStr: endStr } =
      calculateZeroSecondLunchTarget(punchEpoch, duration);

    const startStr = lastPunchTime || formatTime(new Date(punchEpoch));
    const initialRemaining = calculateRemainingSeconds(startMinuteEpoch, duration, now, targetEpoch);

    setLunchActive(true);
    setLunchStartEpoch(startMinuteEpoch);
    setLunchTargetEpoch(targetEpoch);
    setRemainingSeconds(initialRemaining);
    setLunchStartTimeStr(startStr);
    setExpectedEndTimeStr(endStr);

    startLunchBackgroundKeepAlive(endStr);
    if (!companionHandlingNotificationsRef.current) {
      startMobileLunchNotification(startMinuteEpoch, duration, endStr, targetEpoch);
      void scheduleServerLunchPush(targetEpoch, duration, endStr);
    }
    scheduleAndroidNativeLunchAlarm(targetEpoch, endStr);

    if (autoPunchConfig.autoLunchReturnEnabled) {
      void syncAutoPunchToServer(autoPunchConfig, {
        active: true,
        targetEpoch,
        expectedEndStr: endStr,
      });
    }

    if (punches.length > 0) {
      const updated = [...punches];
      updated[0] = { ...updated[0], isLunch: true, type: 'almoco_ida' };
      setPunches(updated);
      localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(updated));
    }

    localStorage.setItem(
      STORAGE_KEYS.ACTIVE_LUNCH,
      JSON.stringify({
        startEpoch: startMinuteEpoch,
        targetEpoch,
        durationMinutes: duration,
        startTimeStr: startStr,
        expectedEndTimeStr: endStr,
      })
    );
  };

  const handleDismissLunch = () => setShowLunchPrompt(false);

  const handleCancelLunch = () => {
    setLunchActive(false);
    setLunchStartEpoch(null);
    setLunchTargetEpoch(null);
    stopLunchBackgroundKeepAlive();
    clearMobileLunchNotification();
    void cancelServerLunchPush();
    cancelAndroidNativeLunchAlarm();
    localStorage.removeItem(STORAGE_KEYS.ACTIVE_LUNCH);
  };

  const handleFastForwardDemo = () => {
    unlockAudioEngine();
    const demoTarget = Date.now() + 5000;
    const fakeStart = demoTarget - lunchDurationMinutes * 60 * 1000;
    const newEndStr = formatTime(new Date(demoTarget));
    setLunchStartEpoch(fakeStart);
    setLunchTargetEpoch(demoTarget);
    setRemainingSeconds(5);
    setExpectedEndTimeStr(newEndStr);

    localStorage.setItem(
      STORAGE_KEYS.ACTIVE_LUNCH,
      JSON.stringify({
        startEpoch: fakeStart,
        targetEpoch: demoTarget,
        durationMinutes: lunchDurationMinutes,
        startTimeStr: lunchStartTimeStr,
        expectedEndTimeStr: newEndStr,
      })
    );

    startLunchBackgroundKeepAlive(newEndStr);
    if (!companionHandlingNotificationsRef.current) {
      startMobileLunchNotification(fakeStart, lunchDurationMinutes, newEndStr, demoTarget);
      void scheduleServerLunchPush(demoTarget, lunchDurationMinutes, newEndStr);
    }
    scheduleAndroidNativeLunchAlarm(demoTarget, newEndStr);
    if (autoPunchConfig.autoLunchReturnEnabled) {
      void syncAutoPunchToServer(autoPunchConfig, {
        active: true,
        targetEpoch: demoTarget,
        expectedEndStr: newEndStr,
      });
    }
  };

  const handleAddScheduledPunch = (input: {
    targetTime: string;
    recurrence: ScheduledPunchRecurrence;
    punchMode: ScheduledPunchMode;
    label?: string;
  }) => {
    const { targetEpoch, isTomorrow } = computeNextScheduledEpoch(input.targetTime, new Date());
    const newJob: ScheduledPunchJob = {
      id: `sched-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      enabled: true,
      targetTime: input.targetTime,
      targetEpoch,
      recurrence: input.recurrence,
      punchMode: input.punchMode,
      label: input.label,
      status: 'pending',
    };
    const nextCfg: AutoPunchConfig = {
      ...autoPunchConfig,
      scheduledJobs: [newJob, ...autoPunchConfig.scheduledJobs],
    };
    setAutoPunchConfig(nextCfg);
    persistConfigPatch({ autoPunchConfig: nextCfg });
    void syncAutoPunchToServer(nextCfg);
    showTimedToast(
      `⏰ Ponto automático programado para ${isTomorrow ? 'amanhã' : 'hoje'} às ${input.targetTime}!`
    );
  };

  const handleToggleScheduledPunch = (jobId: string) => {
    const now = new Date();
    const nextJobs = autoPunchConfig.scheduledJobs.map((j) => {
      if (j.id !== jobId) return j;
      const nextEnabled = !j.enabled;
      if (!nextEnabled) {
        return { ...j, enabled: false };
      }
      const { targetEpoch } = computeNextScheduledEpoch(j.targetTime, now);
      return {
        ...j,
        enabled: true,
        status: 'pending' as const,
        targetEpoch,
        lastError: undefined,
      };
    });
    const nextCfg: AutoPunchConfig = { ...autoPunchConfig, scheduledJobs: nextJobs };
    setAutoPunchConfig(nextCfg);
    persistConfigPatch({ autoPunchConfig: nextCfg });
    void syncAutoPunchToServer(nextCfg);
  };

  const handleDeleteScheduledPunch = (jobId: string) => {
    const nextCfg: AutoPunchConfig = {
      ...autoPunchConfig,
      scheduledJobs: autoPunchConfig.scheduledJobs.filter((j) => j.id !== jobId),
    };
    setAutoPunchConfig(nextCfg);
    persistConfigPatch({ autoPunchConfig: nextCfg });
    void syncAutoPunchToServer(nextCfg);
  };

  const handleToggleAutoLunchReturn = (enabled: boolean) => {
    const nextCfg: AutoPunchConfig = {
      ...autoPunchConfig,
      autoLunchReturnEnabled: enabled,
    };
    setAutoPunchConfig(nextCfg);
    persistConfigPatch({ autoPunchConfig: nextCfg });
    void syncAutoPunchToServer(nextCfg);
    showTimedToast(
      enabled
        ? '🤖 Retorno automático do almoço ativado (baterá sozinho ao zerar).'
        : '🔔 Retorno automático desativado (apenas tocará o alarme).'
    );
  };

  const handleChangeAutoLunchMode = (mode: ScheduledPunchMode) => {
    const nextCfg: AutoPunchConfig = {
      ...autoPunchConfig,
      autoLunchReturnMode: mode,
    };
    setAutoPunchConfig(nextCfg);
    persistConfigPatch({ autoPunchConfig: nextCfg });
    void syncAutoPunchToServer(nextCfg);
  };

  const handleUpdateCloudServerUrl = (rawUrl: string) => {
    const cleaned = rawUrl.trim().replace(/\/+$/, '');
    if (cleaned && !isValidCloudServerUrl(cleaned)) {
      showTimedToast('Informe uma URL HTTPS válida (ou deixe vazio para o servidor atual).');
      return;
    }
    const nextCfg: AutoPunchConfig = {
      ...autoPunchConfig,
      cloudServerUrl: cleaned,
    };
    setAutoPunchConfig(nextCfg);
    persistConfigPatch({ autoPunchConfig: nextCfg });
    void pullCloudExecutionStatus().then(() => syncAutoPunchToServer(nextCfg));
    showTimedToast(
      cleaned
        ? '🔗 Endereço do servidor 24h atualizado e testado.'
        : '🔗 Usando o servidor padrão do próprio site.'
    );
  };

  const handleInitiatePunchFromAlarm = () => {
    stopAlarmLoop();
    stopLunchBackgroundKeepAlive();
    setShowAlarmModal(false);
    setLunchActive(false);
    setLunchTargetEpoch(null);
    clearMobileLunchNotification();
    void cancelServerLunchPush();
    cancelAndroidNativeLunchAlarm();
    localStorage.removeItem(STORAGE_KEYS.ACTIVE_LUNCH);
    startTransition(() => {
      handleInitiatePunch();
    });
  };

  const handleDismissAlarmOnly = () => {
    stopAlarmLoop();
    stopLunchBackgroundKeepAlive();
    setShowAlarmModal(false);
    setLunchActive(false);
    setLunchTargetEpoch(null);
    clearMobileLunchNotification();
    void cancelServerLunchPush();
    cancelAndroidNativeLunchAlarm();
    localStorage.removeItem(STORAGE_KEYS.ACTIVE_LUNCH);
  };

  // Active resolved visuals (supports live modal preview!)
  const activeThemeColor = visualPreview?.themeColor ?? themeColor;
  const activeCustomHex = visualPreview?.customAccentHex ?? customAccentHex;
  const activeIsDarkMode = visualPreview?.isDarkMode ?? isDarkMode;
  const activeBackgroundStyle = visualPreview?.backgroundStyle ?? backgroundStyle;
  const activeClockStyle = visualPreview?.clockStyle ?? clockStyle;
  const activeSurfaceStyle = visualPreview?.surfaceStyle ?? surfaceStyle;
  const activeRadiusStyle = visualPreview?.radiusStyle ?? radiusStyle;
  const activeBackdropSpeed = visualPreview?.backdropSpeed ?? backdropSpeed;
  const activeBackdropInteractive = visualPreview?.backdropInteractive ?? backdropInteractive;
  const activeMatrixEnabled = visualPreview?.matrixEnabled ?? matrixEnabled;
  const activeMatrixOpacity = visualPreview?.matrixOpacity ?? matrixOpacity;

  const currentVisualConfig: VisualThemeConfig = {
    themeColor: activeThemeColor,
    customAccentHex: activeCustomHex,
    isDarkMode: activeIsDarkMode,
    backgroundStyle: activeBackgroundStyle,
    clockStyle: activeClockStyle,
    surfaceStyle: activeSurfaceStyle,
    radiusStyle: activeRadiusStyle,
    backdropSpeed: activeBackdropSpeed,
    backdropInteractive: activeBackdropInteractive,
    matrixEnabled: activeMatrixEnabled,
    matrixOpacity: activeMatrixOpacity,
  };

  const resolvedThemeSnapshot = useMemo(
    () => resolveThemeHexSnapshot(activeThemeColor, activeCustomHex, activeIsDarkMode),
    [activeThemeColor, activeCustomHex, activeIsDarkMode]
  );

  const activeBackgroundLabel = useMemo(() => {
    const labels: Record<BackgroundStyle, string> = {
      color_rain: 'Chuva de Cores',
      lightning: 'Raio & Tempestade',
      constellation: 'Constelação',
      waves: 'Ondas Neon',
      prism_waves: 'Ondas Prismáticas',
      hexgrid: 'Malha Hexagonal',
      starfield: 'Nebulosa & Estrelas',
      meteors: 'Chuva de Meteoros',
      fireflies: 'Vaga-lumes Neon',
      radar: 'Sonar Radar',
      matrix: 'Chuva Matrix',
      grid: 'Grade Retro',
      aurora: 'Aurora Suave',
      minimal: 'Limpo',
    };
    return labels[activeBackgroundStyle] || activeBackgroundStyle;
  }, [activeBackgroundStyle]);

  // Apply root tokens dynamically (including custom hex color tokens & surface/radius attributes)
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', activeIsDarkMode);
    root.setAttribute('data-accent', activeThemeColor);
    root.setAttribute('data-surface', activeSurfaceStyle);
    root.setAttribute('data-radius', activeRadiusStyle);

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', activeIsDarkMode ? '#07090d' : '#f1f4f9');
    }

    const customVarNames = [
      '--pf-accent',
      '--pf-accent-hover',
      '--pf-accent-fg',
      '--pf-accent-text',
      '--pf-accent-soft',
      '--pf-accent-border',
      '--pf-accent-glow',
    ];

    if (activeThemeColor === 'custom') {
      const tokens = computeCustomAccentTokens(activeCustomHex, activeIsDarkMode);
      root.style.setProperty('--pf-accent', tokens.accent);
      root.style.setProperty('--pf-accent-hover', tokens.accentHover);
      root.style.setProperty('--pf-accent-fg', tokens.accentFg);
      root.style.setProperty('--pf-accent-text', tokens.accentText);
      root.style.setProperty('--pf-accent-soft', tokens.accentSoft);
      root.style.setProperty('--pf-accent-border', tokens.accentBorder);
      root.style.setProperty('--pf-accent-glow', tokens.accentGlow);
    } else {
      customVarNames.forEach((v) => root.style.removeProperty(v));
    }
  }, [activeIsDarkMode, activeThemeColor, activeCustomHex, activeSurfaceStyle, activeRadiusStyle]);

  const VIBRANT_QUICK_COLORS = CURATED_THEME_PALETTES.filter((c) => c.group === 'vibrant');
  const DARK_QUICK_COLORS = CURATED_THEME_PALETTES.filter((c) => c.group === 'dark-light');

  const miniWidgetPayload = useMemo(
    () => buildWidgetPayload(todayPunches, workSchedule, currentDate, privacyMode),
    [todayPunches, workSchedule, currentDate, privacyMode]
  );

  const latestChronologicalTodayPunch = useMemo(() => {
    if (todayPunches.length === 0) return undefined;
    const sorted = [...todayPunches].sort(
      (a, b) => timeStringToMinutes(a.shortTime || a.time) - timeStringToMinutes(b.shortTime || b.time)
    );
    return sorted[sorted.length - 1];
  }, [todayPunches]);

  const shiftEndedToday = useMemo(
    () =>
      Boolean(
        overlaySnapshot.hasFirstPunchToday &&
          !lunchActive &&
          !overlaySnapshot.shiftActiveNow &&
          (latestChronologicalTodayPunch?.type === 'saida' || todayPunches.length >= 4)
      ),
    [
      overlaySnapshot.hasFirstPunchToday,
      overlaySnapshot.shiftActiveNow,
      lunchActive,
      latestChronologicalTodayPunch?.type,
      todayPunches.length,
    ]
  );

  const lastClientCompanionPostRef = useRef<number>(0);

  const syncStateToCompanion = useCallback(
    async (explicitCode?: string, showFeedback = false) => {
      const code = normalizeCompanionCode(explicitCode || companionCode);
      if (!code) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;

      const sortedRecords = [...todayPunches].sort(
        (a, b) => timeStringToMinutes(a.shortTime || a.time) - timeStringToMinutes(b.shortTime || b.time)
      );
      const sortedTodayTimes = sortedRecords
        .map((p) => p.shortTime || p.time.slice(0, 5))
        .filter(Boolean);
      const latestTodayPunch = sortedRecords[sortedRecords.length - 1];
      const nowEpoch = Date.now();
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo';
      const timezoneOffsetMinutes = new Date(nowEpoch).getTimezoneOffset();

      const payload: Partial<CompanionStatePayload> & { code: string; portalUser?: string } = {
        code,
        webAppUrl: typeof window !== 'undefined' ? window.location.origin : '',
        hasFirstPunchToday: overlaySnapshot.hasFirstPunchToday,
        lunchActive,
        lunchStartEpoch,
        lunchTargetEpoch,
        expectedLunchEndStr: expectedEndTimeStr || '--:--',
        overlayMode: overlayReminderConfig.overlayMode,
        workedText: overlaySnapshot.workloadStatusText,
        workedMinutes: overlaySnapshot.workedMinutes,
        expectedMinutes: overlaySnapshot.expectedMinutes,
        remainingWorkMinutes: overlaySnapshot.remainingWorkMinutes,
        remainingWorkText: overlaySnapshot.remainingWorkFormatted,
        predictedExitStr: overlaySnapshot.predictedExitTimeShort,
        workloadPercent: overlaySnapshot.workloadPercent,
        workloadReached: overlaySnapshot.isWorkloadReached,
        workloadTargetEpoch: overlaySnapshot.workloadTargetEpoch,
        shiftActiveNow: overlaySnapshot.shiftActiveNow,
        shiftEndedToday,
        dateRaw: todayRawStr,
        timeZone,
        timezoneOffsetMinutes,
        anchorEpoch: nowEpoch,
        anchorWorkedMinutes: overlaySnapshot.workedMinutes,
        anchorLiveBankMinutes: overlaySnapshot.liveBankTotalMinutes,
        anchorTodayDeltaMinutes: overlaySnapshot.todayDeltaMinutes,
        portalUser: usuario.trim() || undefined,
        hourlyBankReminderEnabled: overlayReminderConfig.hourlyBankReminderEnabled,
        nextHourlyBankEpoch: overlayEval.nextHourlyReminderEpoch,
        bankText: `${overlaySnapshot.liveBankFormatted} (${overlaySnapshot.todayDeltaFormatted})`,
        nextPunchLabel: miniWidgetPayload.nextPunchLabel,
        todayPunchesSummary:
          sortedTodayTimes.length > 0 ? sortedTodayTimes.join(' · ') : 'Sem batidas hoje',
        lastPunchType: latestTodayPunch?.type || '',
        lastPunchShortTime: latestTodayPunch?.shortTime || '',
        autoOpenWebOnLunchEnd: true,
        suppressWebNotifications: overlayReminderConfig.suppressWebWhenCompanionActive,
        theme: {
          ...resolvedThemeSnapshot,
          backgroundStyle: activeBackgroundStyle,
          radiusStyle: activeRadiusStyle,
          backdropSpeed: activeBackdropSpeed,
        },
      };

      lastClientCompanionPostRef.current = nowEpoch;
      setCompanionStatus((prev) => ({ ...prev, syncing: true, error: undefined }));
      try {
        const res = await fetch(
          buildCloudApiUrl('/api/companion/state', autoPunchConfig.cloudServerUrl),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          }
        );
        const contentType = res.headers.get('content-type') || '';
        const data = contentType.includes('application/json')
          ? ((await res.json().catch(() => ({}))) as {
              ok?: boolean;
              companionConnected?: boolean;
              state?: CompanionStatePayload;
              error?: string;
            })
          : {};
        if (res.ok && data.ok && data.state) {
          setCompanionStatus((prev) => ({
            syncing: false,
            connected:
              typeof data.companionConnected === 'boolean'
                ? data.companionConnected
                : prev.connected,
            eventSeq: data.state!.eventSeq,
            lastSyncEpoch: data.state!.updatedAtEpoch,
            lastAckEpoch: data.state!.lastCompanionAckEpoch,
            lastDeviceLabel: data.state!.lastCompanionDeviceLabel,
            autoSyncStatus: data.state!.autoSyncStatus,
            lastAutoSyncEpoch: data.state!.lastAutoSyncEpoch,
          }));
          if (showFeedback) {
            showTimedToast(`📱 Estado e tema enviados ao App Companion (${code})!`);
          }
        } else {
          setCompanionStatus((prev) => ({
            ...prev,
            syncing: false,
            error: data.error || 'Servidor não respondeu ao vínculo Companion.',
          }));
        }
      } catch {
        setCompanionStatus((prev) => ({
          ...prev,
          syncing: false,
          error: 'Sem conexão com o backend Companion.',
        }));
      }
    },
    [
      companionCode,
      todayPunches,
      todayRawStr,
      usuario,
      lunchActive,
      lunchStartEpoch,
      lunchTargetEpoch,
      expectedEndTimeStr,
      shiftEndedToday,
      overlayReminderConfig.overlayMode,
      overlayReminderConfig.hourlyBankReminderEnabled,
      overlayReminderConfig.suppressWebWhenCompanionActive,
      overlaySnapshot.hasFirstPunchToday,
      overlaySnapshot.workloadStatusText,
      overlaySnapshot.workedMinutes,
      overlaySnapshot.expectedMinutes,
      overlaySnapshot.remainingWorkMinutes,
      overlaySnapshot.remainingWorkFormatted,
      overlaySnapshot.predictedExitTimeShort,
      overlaySnapshot.workloadPercent,
      overlaySnapshot.isWorkloadReached,
      overlaySnapshot.workloadTargetEpoch,
      overlaySnapshot.shiftActiveNow,
      overlaySnapshot.liveBankTotalMinutes,
      overlaySnapshot.todayDeltaMinutes,
      overlaySnapshot.liveBankFormatted,
      overlaySnapshot.todayDeltaFormatted,
      overlayEval.nextHourlyReminderEpoch,
      miniWidgetPayload.nextPunchLabel,
      resolvedThemeSnapshot,
      activeBackgroundStyle,
      activeRadiusStyle,
      activeBackdropSpeed,
      autoPunchConfig.cloudServerUrl,
      showTimedToast,
    ]
  );

  const companionSyncKey = [
    companionCode,
    todayRawStr,
    todayPunches.length,
    latestChronologicalTodayPunch?.id || '',
    latestChronologicalTodayPunch?.shortTime || '',
    latestChronologicalTodayPunch?.type || '',
    overlaySnapshot.hasFirstPunchToday,
    shiftEndedToday,
    lunchActive,
    lunchStartEpoch ?? 0,
    lunchTargetEpoch ?? 0,
    expectedEndTimeStr,
    overlayReminderConfig.overlayMode,
    overlayReminderConfig.hourlyBankReminderEnabled,
    overlayReminderConfig.suppressWebWhenCompanionActive,
    overlaySnapshot.workedMinutes,
    overlaySnapshot.remainingWorkMinutes,
    overlaySnapshot.predictedExitTimeShort,
    overlaySnapshot.workloadPercent,
    overlaySnapshot.isWorkloadReached,
    overlaySnapshot.workloadTargetEpoch ?? 0,
    overlaySnapshot.shiftActiveNow,
    overlaySnapshot.liveBankFormatted,
    overlayEval.nextHourlyReminderEpoch ?? 0,
    resolvedThemeSnapshot.accentHex,
    resolvedThemeSnapshot.isDarkMode,
    activeBackgroundStyle,
    activeRadiusStyle,
    activeBackdropSpeed,
  ].join('|');

  const lastCompanionSyncKeyRef = useRef<string>('');
  useEffect(() => {
    if (companionSyncKey === lastCompanionSyncKeyRef.current) return;
    lastCompanionSyncKeyRef.current = companionSyncKey;
    const timer = setTimeout(() => {
      void syncStateToCompanion();
    }, 180);
    return () => clearTimeout(timer);
  }, [companionSyncKey, syncStateToCompanion]);

  // 1-minute active workday heartbeat from Web App -> Companion (starts after 1st punch, stops after `saida`, resumes next day)
  useEffect(() => {
    if (!overlaySnapshot.hasFirstPunchToday || shiftEndedToday) {
      return;
    }
    const interval = setInterval(() => {
      if (Date.now() - lastClientCompanionPostRef.current >= COMPANION_AUTO_SYNC_INTERVAL_MS - 5000) {
        void syncStateToCompanion();
      }
    }, COMPANION_AUTO_SYNC_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [overlaySnapshot.hasFirstPunchToday, shiftEndedToday, syncStateToCompanion]);

  // Refresh Companion device ack badge & bidirectional overlayMode changes from Android
  useEffect(() => {
    const pollAck = async () => {
      try {
        const res = await fetch(
          buildCloudApiUrl(
            `/api/companion/state?code=${encodeURIComponent(companionCode)}`,
            autoPunchConfig.cloudServerUrl
          )
        );
        if (!res.ok) return;
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          companionConnected?: boolean;
          state?: CompanionStatePayload | null;
        };
        if (data.ok && data.state) {
          const serverState = data.state;
          setCompanionStatus((prev) => ({
            ...prev,
            connected: Boolean(data.companionConnected),
            eventSeq: serverState.eventSeq,
            lastSyncEpoch: serverState.updatedAtEpoch,
            lastAckEpoch: serverState.lastCompanionAckEpoch,
            lastDeviceLabel: serverState.lastCompanionDeviceLabel,
            autoSyncStatus: serverState.autoSyncStatus,
            lastAutoSyncEpoch: serverState.lastAutoSyncEpoch,
          }));
          if (
            Date.now() - lastLocalOverlayModeChangeRef.current > 4000 &&
            (serverState.overlayMode === 'detailed' || serverState.overlayMode === 'simplified') &&
            serverState.overlayMode !== currentOverlayModeRef.current
          ) {
            setOverlayReminderConfig((prev) => {
              if (prev.overlayMode === serverState.overlayMode) return prev;
              const next = { ...prev, overlayMode: serverState.overlayMode };
              persistConfigPatch({ overlayReminderConfig: next });
              return next;
            });
          }
        }
      } catch {
        // Ignore silent ack poll error
      }
    };
    void pollAck();
    const pollMs = activeTab === 'widget' || lunchActive || showFloatingMiniWidget ? 8000 : 20000;
    const interval = setInterval(pollAck, pollMs);
    return () => clearInterval(interval);
  }, [
    activeTab,
    lunchActive,
    showFloatingMiniWidget,
    companionCode,
    autoPunchConfig.cloudServerUrl,
    persistConfigPatch,
  ]);

  const handleRegenerateCompanionCode = useCallback(() => {
    const fresh = generateCompanionCode();
    setCompanionCode(fresh);
    try {
      localStorage.setItem(STORAGE_KEYS.COMPANION_CODE, fresh);
    } catch {}
    lastCompanionSyncKeyRef.current = '';
    void syncStateToCompanion(fresh, true);
  }, [syncStateToCompanion]);

  return (
    <div className="min-h-screen pf-canvas flex flex-col font-sans relative transition-colors duration-200">
      {/* 8-Scene Interactive Pointer-Reactive Backdrop */}
      <MatrixBackground
        color={activeThemeColor}
        customAccentHex={activeCustomHex}
        enabled={activeMatrixEnabled}
        opacity={activeMatrixOpacity}
        isDarkMode={activeIsDarkMode}
        backgroundStyle={activeBackgroundStyle}
        speed={activeBackdropSpeed}
        interactiveMouse={activeBackdropInteractive}
      />

      {/* Sleek 3-Zone Top Bar (opaque surface prevents scrolled metrics from bleeding behind header text) */}
      <header className="border-b pf-border pf-surface-solid sticky top-0 z-30 transition-colors shadow-sm">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-3">
          {/* Left: Clean Brand Wordmark */}
          <div className="flex flex-col justify-center shrink-0 leading-none">
            <div className="flex items-center gap-2">
              <div className="bg-slate-950 text-white dark:bg-white dark:text-slate-950 px-2 py-0.5 rounded font-black text-[11px] tracking-tighter uppercase border pf-border">
                GRUPO
              </div>
              <span className="font-extrabold text-sm sm:text-base tracking-tight">
                pernambucanas
              </span>
            </div>
            <span className="text-[9px] sm:text-[10px] font-bold tracking-[0.06em] uppercase pf-dev-credit-glow mt-1 whitespace-nowrap">
              DESENVOLVEDOR: MARCOS ROBERTO
            </span>
          </div>

          {/* Center: Single-Line Navigation Links (Desktop inline) */}
          <nav className="hidden md:flex items-center gap-1 pf-surface-muted p-1 pf-control-radius border pf-border">
            {(
              [
                { id: 'ponto', label: 'Registro de Ponto', icon: Fingerprint },
                { id: 'banco', label: 'Banco de Horas', icon: TrendingUp },
                { id: 'widget', label: 'Widget & App', icon: Smartphone },
                { id: 'visual', label: 'Estúdio Visual', icon: Palette },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                    isActive ? 'pf-btn-accent' : 'pf-text-muted hover:opacity-90'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right: Focused Studio Utilities + Primary INICIAR CTA */}
          <div className="flex items-center gap-1.5 shrink-0">
            <PWAInstallPrompt />

            {/* Privacy Mask Toggle */}
            <button
              type="button"
              onClick={() => {
                const next = !privacyMode;
                setPrivacyMode(next);
                persistConfigPatch({ privacyMode: next });
              }}
              aria-label={privacyMode ? 'Mostrar horários e CPF' : 'Ocultar horários e CPF (Privacidade)'}
              title={privacyMode ? 'Modo Privacidade Ativo (clique para revelar)' : 'Modo Privacidade (oculta CPF e horários)'}
              className={`p-2 pf-control-radius border transition cursor-pointer ${
                privacyMode ? 'pf-bg-accent-soft pf-border-accent pf-text-accent' : 'pf-surface-muted pf-border pf-text-muted'
              }`}
            >
              {privacyMode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>

            {/* Quick Palette Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowQuickThemeMenu((v) => !v)}
                aria-label="Trocar cor do tema"
                title="Cor principal rápida"
                className="p-2 pf-control-radius pf-surface-muted border pf-border hover:opacity-90 transition cursor-pointer flex items-center gap-1.5"
              >
                <span
                  className="w-3.5 h-3.5 rounded-full border border-black/20"
                  style={{ backgroundColor: 'var(--pf-accent)' }}
                />
              </button>

              {showQuickThemeMenu && (
                <div className="absolute right-0 mt-2 w-72 max-h-[75vh] overflow-y-auto pf-surface-solid border pf-border pf-card-radius shadow-2xl p-3 z-50 space-y-2.5">
                  <div className="flex items-center justify-between text-[11px] font-bold pf-text-muted">
                    <span>Cor Rápida (24 Cores)</span>
                    <button
                      type="button"
                      onClick={() => {
                        setShowQuickThemeMenu(false);
                        setActiveTab('visual');
                      }}
                      className="pf-text-accent hover:underline cursor-pointer"
                    >
                      Abrir Estúdio
                    </button>
                  </div>

                  <div className="space-y-2">
                    <div>
                      <div className="text-[9px] font-bold uppercase tracking-wider pf-text-muted mb-1">
                        Vibrantes ({VIBRANT_QUICK_COLORS.length})
                      </div>
                      <div className="grid grid-cols-4 gap-1.5">
                        {VIBRANT_QUICK_COLORS.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => {
                              handleUpdateVisual({ themeColor: c.id });
                              setShowQuickThemeMenu(false);
                            }}
                            title={c.name}
                            className={`flex flex-col items-center p-1.5 rounded-lg border cursor-pointer transition ${
                              activeThemeColor === c.id
                                ? 'pf-surface-muted pf-border-accent-solid ring-1 ring-[var(--pf-accent)]'
                                : 'pf-border hover:pf-surface-muted'
                            }`}
                          >
                            <span
                              className="w-4 h-4 rounded-full border border-black/15"
                              style={{ backgroundColor: activeIsDarkMode ? c.darkHex : c.hex }}
                            />
                            <span className="text-[9px] font-semibold mt-1 truncate w-full text-center">
                              {c.name}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="pt-2 border-t pf-border">
                      <div className="flex items-center justify-between text-[9px] font-bold uppercase tracking-wider pf-text-muted mb-1">
                        <span>Escuras ({DARK_QUICK_COLORS.length})</span>
                        <span className="pf-text-accent normal-case font-semibold">Tema Claro</span>
                      </div>
                      <div className="grid grid-cols-4 gap-1.5">
                        {DARK_QUICK_COLORS.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => {
                              handleUpdateVisual({ themeColor: c.id });
                              setShowQuickThemeMenu(false);
                            }}
                            title={`${c.name} (Ideal para Tema Claro)`}
                            className={`flex flex-col items-center p-1.5 rounded-lg border cursor-pointer transition ${
                              activeThemeColor === c.id
                                ? 'pf-surface-muted pf-border-accent-solid ring-1 ring-[var(--pf-accent)]'
                                : 'pf-border hover:pf-surface-muted'
                            }`}
                          >
                            <span
                              className="w-4 h-4 rounded-full border border-black/20 dark:border-white/25"
                              style={{ backgroundColor: c.hex }}
                            />
                            <span className="text-[9px] font-semibold mt-1 truncate w-full text-center">
                              {c.name}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Light / Dark Quick Toggle */}
            <button
              type="button"
              onClick={() => handleUpdateVisual({ isDarkMode: !activeIsDarkMode })}
              aria-label={activeIsDarkMode ? 'Mudar para Tema Claro' : 'Mudar para Tema Escuro'}
              title={activeIsDarkMode ? 'Tema Claro' : 'Tema Escuro'}
              className="p-2 pf-control-radius pf-surface-muted border pf-border hover:opacity-90 transition cursor-pointer"
            >
              {activeIsDarkMode ? (
                <Sun className="w-4 h-4 pf-text-accent" />
              ) : (
                <Moon className="w-4 h-4 pf-text-accent" />
              )}
            </button>

            {/* Settings */}
            <button
              type="button"
              onClick={() => {
                setShowQuickThemeMenu(false);
                setShowSettingsModal(true);
              }}
              aria-label="Abrir configurações do aplicativo"
              title="Configurações Gerais (Credenciais, Alarme, Escala e Notificações)"
              className="p-2 pf-text-muted hover:pf-text-accent pf-control-radius pf-surface-muted border pf-border transition cursor-pointer"
            >
              <Settings className="w-4 h-4" />
            </button>

            {/* Primary INICIAR CTA in Header */}
            {isConfigured && (
              <button
                type="button"
                onClick={() => handleInitiatePunch('real')}
                disabled={isPunching}
                className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 pf-btn-accent pf-control-radius font-extrabold text-xs cursor-pointer transition"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>INICIAR</span>
              </button>
            )}
          </div>
        </div>

        {/* Mobile 4-Tab Grid Bar (All 4 tabs visible without clipping on 390px) */}
        <div className="md:hidden border-t pf-border px-2.5 py-2 grid grid-cols-4 gap-1.5">
          {(
            [
              { id: 'ponto', label: 'Ponto', icon: Fingerprint },
              { id: 'banco', label: 'Banco', icon: TrendingUp },
              { id: 'widget', label: 'Widget', icon: Smartphone },
              { id: 'visual', label: 'Visual', icon: Palette },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex items-center justify-center gap-1 px-2 py-1.5 pf-control-radius text-[11px] font-bold whitespace-nowrap transition cursor-pointer ${
                  isActive ? 'pf-btn-accent' : 'pf-surface-muted pf-text-muted'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-6 sm:py-8 flex flex-col items-center justify-start space-y-5 relative z-10">
        {appToast && (
          <div className="pf-no-print w-full max-w-6xl pf-bg-accent-soft border pf-border-accent pf-control-radius px-4 py-2.5 text-xs font-semibold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 pf-text-accent shrink-0" />
            <span>{appToast}</span>
          </div>
        )}

        {/* TAB 1: REGISTRO DE PONTO (BENTO WORKSPACE) */}
        {activeTab === 'ponto' && (
          <div className="w-full flex flex-col items-center space-y-5">
            {/* Compact Status Header Strip */}
            <div className="w-full max-w-6xl pf-surface border pf-control-radius px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-extrabold">Portal Nossa Gente</span>
                <span className="pf-text-muted">·</span>
                <span className="pf-text-secondary">
                  {isConfigured
                    ? `Conectado: ${maskCredentialDisplay(usuario, privacyMode)}`
                    : 'Credenciais não configuradas'}
                </span>
                <span className="pf-text-muted hidden sm:inline">·</span>
                <button
                  type="button"
                  onClick={() =>
                    notificationPermission === 'default'
                      ? handleEnableMobileNotifications()
                      : setShowSettingsModal(true)
                  }
                  className="hidden sm:inline pf-text-muted hover:pf-text-accent transition cursor-pointer"
                >
                  Notificações:{' '}
                  <strong className={notificationPermission === 'granted' ? 'text-emerald-600 dark:text-emerald-400' : 'pf-text-accent'}>
                    {notificationPermission === 'granted'
                      ? 'Ativas'
                      : notificationPermission === 'denied'
                        ? 'Bloqueadas'
                        : 'Ativar'}
                  </strong>
                </button>
              </div>

              <div className="flex items-center gap-2">
                {!isConfigured && (
                  <button
                    type="button"
                    onClick={() => setShowFirstSetupModal(true)}
                    className="px-3 py-1.5 pf-btn-accent font-bold pf-control-radius text-xs cursor-pointer"
                  >
                    Configurar Login
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setActiveTab('widget')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 pf-surface-muted border pf-border pf-control-radius text-[11px] font-bold hover:opacity-90 cursor-pointer"
                >
                  <Pin className="w-3 h-3 pf-text-accent" />
                  <span>{widgetPinned ? 'Widget Ativo' : 'Widget Celular'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleOpenFloatingMiniWidget}
                  title="Abrir Widget Flutuante (PiP / Mini-Card)"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 pf-surface-muted border pf-border pf-control-radius text-[11px] font-bold hover:opacity-90 cursor-pointer"
                >
                  <PictureInPicture2 className="w-3 h-3 pf-text-accent" />
                  <span className="hidden sm:inline">Flutuante</span>
                </button>

                <a
                  href={PORTAL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 pf-surface-muted border pf-border pf-control-radius text-[11px] font-semibold hover:opacity-90"
                >
                  <ExternalLink className="w-3 h-3 pf-text-accent" />
                  <span className="hidden sm:inline">Portal</span>
                </a>
              </div>
            </div>

            {isPunching && (
              <div className="w-full max-w-6xl pf-bg-accent-soft border pf-border-accent-solid pf-control-radius p-4 flex items-center gap-3">
                <RotateCw className="w-5 h-5 pf-text-accent animate-spin shrink-0" />
                <div className="flex-1">
                  <h5 className="text-xs font-bold pf-text-accent uppercase tracking-wider">
                    Registrando Ponto...
                  </h5>
                  <p className="text-xs pf-text-secondary mt-0.5">{punchProgressMessage}</p>
                </div>
              </div>
            )}

            {punchError && (
              <div className="w-full max-w-6xl bg-red-500/10 border border-red-500/40 pf-control-radius p-4 flex items-start gap-3">
                <ShieldAlert className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
                <div className="flex-1 text-xs">
                  <h5 className="font-bold text-red-700 dark:text-red-300 mb-1">Falha na Automação</h5>
                  <p className="pf-text-secondary leading-relaxed">{punchError}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setPunchError(null)}
                  className="pf-text-muted hover:opacity-80 cursor-pointer shrink-0 p-1"
                  aria-label="Dispensar aviso de falha"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Bento 2-Column Workspace Card */}
            <PunchHistoryCard
              currentTime={currentTime}
              currentDateStr={currentDateStr}
              currentDate={currentDate}
              punches={todayPunches}
              totalHistoryCount={punches.length}
              incompleteDays={incompleteDays}
              privacyMode={privacyMode}
              schedule={workSchedule}
              clockStyle={activeClockStyle}
              onViewBancoDeHoras={() => setActiveTab('banco')}
              isPunching={isPunching}
              humanMode={humanMode}
              autoVisibility={autoVisibility}
              onToggleHumanMode={() => handleChangeExecutionOption(!humanMode, autoVisibility)}
              onChangeExecutionOption={handleChangeExecutionOption}
              onInitiatePunch={() => handleInitiatePunch('real')}
              onSimulatePunch={() => handleInitiatePunch('simulado')}
              onQuickManualPunch={() => handleConfirmPunchFromX(new Date(), { isSimulated: false })}
              onDeletePunch={handleDeletePunch}
              onTestPortalConnection={() => handleTestPortalConnection()}
              onTestHumanPortal={() => handleTestPortalConnection({ forceHuman: true })}
              onVerifyPunchesToday={handleVerifyPunchesToday}
              isVerifyingPunches={isVerifyingPunches}
            />

            {/* Programmed Auto-Punch & Optional Auto Lunch Return Card */}
            <AutoPunchSchedulerCard
              config={autoPunchConfig}
              currentDate={currentDate}
              isConfigured={isConfigured}
              isOnline={isOnline}
              lunchActive={lunchActive}
              expectedLunchEndStr={expectedEndTimeStr}
              cloudSyncInfo={cloudSyncInfo}
              onAddSchedule={handleAddScheduledPunch}
              onToggleSchedule={handleToggleScheduledPunch}
              onDeleteSchedule={handleDeleteScheduledPunch}
              onToggleAutoLunchReturn={handleToggleAutoLunchReturn}
              onChangeAutoLunchMode={handleChangeAutoLunchMode}
              onUpdateCloudServerUrl={handleUpdateCloudServerUrl}
              onSyncCloudNow={() => {
                void pullCloudExecutionStatus().then(() => syncAutoPunchToServer());
              }}
            />

            {/* Compact Automation Guide */}
            <div className="w-full max-w-6xl pf-surface border pf-control-radius p-4 pf-text-muted text-xs flex items-start gap-3">
              <HelpCircle className="w-4 h-4 pf-text-accent shrink-0 mt-0.5" />
              <p className="text-[11px] sm:text-xs leading-relaxed">
                <strong className="pf-text-secondary">Fluxo oficial:</strong> Ao clicar em <strong>Marcar ponto</strong>, o sistema acessa <code className="pf-text-accent">pernambucanas.lgcloud.com.br</code>, trata eventuais avisos de login em 5s e executa em <strong>Auto · Ao Vivo</strong>, <strong>Auto · 2º Plano</strong> ou <strong>Manual (✕)</strong>. Em seguida, ativa o contador de almoço e sincroniza o widget no celular.
              </p>
            </div>
          </div>
        )}

        {/* TAB 2: PAINEL DE BANCO DE HORAS */}
        {activeTab === 'banco' && (
          <div className="w-full flex flex-col items-center">
            <BancoDeHorasPanel
              punches={punches}
              schedule={workSchedule}
              baseline={bancoBaseline}
              onUpdateSchedule={handleUpdateSchedule}
              onUpdateBaseline={handleUpdateBancoBaseline}
              onAddManualPunch={handleAddManualPunch}
              onDeletePunch={handleDeletePunch}
              onClearSimulated={handleClearSimulated}
              onExportBackup={handleExportBackup}
              onImportBackup={handleImportBackup}
              themeColor={activeThemeColor}
              isDarkMode={activeIsDarkMode}
              firebaseSyncNode={
                <FirebaseSyncCard
                  user={firebaseUser}
                  authReady={firebaseAuthReady}
                  syncStatus={firebaseSyncStatus}
                  lastSyncAt={firebaseLastSyncAt}
                  errorMessage={firebaseError}
                  onSignIn={handleFirebaseSignIn}
                  onSignOut={handleFirebaseSignOut}
                  onSyncNow={handleFirebaseSyncNow}
                />
              }
            />
          </div>
        )}

        {/* TAB 3: WIDGET NO CELULAR */}
        {activeTab === 'widget' && (
          <div className="w-full flex flex-col items-center">
            <MobileWidgetStudio
              todayPunches={todayPunches}
              schedule={workSchedule}
              currentDate={currentDate}
              privacyMode={privacyMode}
              widgetPinned={widgetPinned}
              notificationPermission={notificationPermission}
              overlaySnapshot={overlaySnapshot}
              overlayConfig={overlayReminderConfig}
              hourlyRemainingSeconds={overlayEval.hourlyRemainingSeconds}
              activeThemeHex={resolvedThemeSnapshot.accentHex}
              activeThemeName={resolvedThemeSnapshot.themeName}
              activeBackgroundLabel={activeBackgroundLabel}
              companionCode={companionCode}
              companionStatus={{
                ...companionStatus,
                autoSyncStatus:
                  companionStatus.autoSyncStatus ??
                  computeCompanionAutoSyncStatus({
                    hasFirstPunchToday: overlaySnapshot.hasFirstPunchToday,
                    shiftEndedToday,
                    lastPunchType: latestChronologicalTodayPunch?.type || '',
                    shiftActiveNow: overlaySnapshot.shiftActiveNow,
                  }),
                notificationsDelegated: companionHandlingNotifications,
              }}
              onRegenerateCompanionCode={handleRegenerateCompanionCode}
              onSyncCompanionNow={() => syncStateToCompanion(undefined, true)}
              onUpdateOverlayConfig={handleUpdateOverlayConfig}
              onTriggerHourlyBankReminderNow={handleTriggerHourlyBankReminderNow}
              onTogglePinWidget={handleTogglePinWidget}
              onForceSyncWidget={handleForceSyncWidget}
              onOpenFloatingMiniWidget={handleOpenFloatingMiniWidget}
              onInitiatePunch={() => handleInitiatePunch('real')}
            />
          </div>
        )}

        {/* TAB 4: ESTÚDIO VISUAL INTERATIVO */}
        {activeTab === 'visual' && (
          <div className="w-full flex flex-col items-center">
            <VisualStudioPanel
              visual={currentVisualConfig}
              onUpdateVisual={handleUpdateVisual}
              onOpenGeneralSettings={() => setShowSettingsModal(true)}
            />
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="border-t pf-border pf-surface py-3.5 text-center text-[11px] pf-text-muted relative z-10">
        <p>LG lugar de gente · Portal Nossa Gente · Pernambucanas SAAA · PontoFácil Studio v3.0</p>
      </footer>

      {/* In-App Floating Mini-Widget Overlay */}
      {showFloatingMiniWidget && (
        <div
          data-testid="floating-mini-widget"
          className={`fixed z-40 pf-surface-solid border pf-border-accent-solid pf-card-radius shadow-2xl transition-all ${
            overlayReminderConfig.overlayMode === 'simplified'
              ? 'px-2.5 py-1.5 flex items-center gap-2'
              : 'w-80 max-w-[calc(100vw-2rem)] p-3.5 space-y-2.5'
          } ${
            lunchActive
              ? 'top-28 right-4 sm:top-auto sm:bottom-4 sm:left-4 sm:right-auto'
              : 'bottom-4 right-4'
          }`}
        >
          {overlayReminderConfig.overlayMode === 'simplified' ? (
            <>
              <span
                onClick={() => handleInitiatePunch('real')}
                title="Toque para bater ponto"
                className="font-mono text-lg font-black tabular-nums pf-text-accent cursor-pointer leading-none"
              >
                {lunchActive
                  ? formatCountdown(remainingSeconds)
                  : privacyMode
                    ? '••:••:••'
                    : currentTime}
              </span>
              <button
                type="button"
                data-testid="floating-widget-mode-toggle"
                onClick={() =>
                  handleUpdateOverlayConfig({
                    overlayMode: 'detailed',
                  })
                }
                className="px-1.5 py-0.5 rounded pf-surface-muted border pf-border text-[9px] font-bold pf-text-accent cursor-pointer hover:opacity-90"
              >
                Detalhar
              </button>
              <button
                type="button"
                onClick={() => setShowFloatingMiniWidget(false)}
                className="pf-text-muted hover:opacity-80 cursor-pointer"
                aria-label="Fechar mini-widget"
              >
                <X className="w-3 h-3" />
              </button>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-extrabold uppercase tracking-wider pf-text-accent truncate">
                  {lunchActive
                    ? 'Almoço Ativo'
                    : overlaySnapshot.hasFirstPunchToday
                      ? `Sobreposto · Hoje (${miniWidgetPayload.punchCount})`
                      : 'Standby · Aguardando'}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    data-testid="floating-widget-mode-toggle"
                    onClick={() =>
                      handleUpdateOverlayConfig({
                        overlayMode: 'simplified',
                      })
                    }
                    className="px-2 py-0.5 rounded-md pf-surface-muted border pf-border text-[10px] font-bold pf-text-accent cursor-pointer hover:opacity-90"
                  >
                    Simples
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowFloatingMiniWidget(false)}
                    className="pf-text-muted hover:opacity-80 cursor-pointer"
                    aria-label="Fechar mini-widget"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="flex items-baseline justify-between">
                <span className="font-mono text-2xl font-black tabular-nums pf-text-accent">
                  {lunchActive
                    ? formatCountdown(remainingSeconds)
                    : privacyMode
                      ? '••:••:••'
                      : currentTime}
                </span>
                <span
                  className={`font-mono text-xs font-extrabold tabular-nums ${
                    overlaySnapshot.liveBankTotalMinutes >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-500'
                  }`}
                >
                  Banco: {overlaySnapshot.liveBankFormatted}
                </span>
              </div>
              <div className="space-y-1.5 text-[11px] pf-surface-muted pf-control-radius border pf-border px-2.5 py-2 leading-snug">
                <div className="flex items-center justify-between gap-2">
                  <span className="pf-text-muted">Restante:</span>
                  <span
                    className={`font-bold text-right font-mono ${
                      overlaySnapshot.isWorkloadReached ? 'text-emerald-600 dark:text-emerald-400' : 'pf-text-accent'
                    }`}
                  >
                    {overlaySnapshot.remainingWorkFormatted}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="pf-text-muted">Carga:</span>
                  <span
                    className={`font-semibold text-right ${
                      overlaySnapshot.isWorkloadReached ? 'text-emerald-600 dark:text-emerald-400' : ''
                    }`}
                  >
                    {overlaySnapshot.workloadStatusText}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="pf-text-muted">Almoço:</span>
                  <span className="font-semibold text-right">{overlaySnapshot.lunchStatusText}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="pf-text-muted">Saldo / Lembrete 1h:</span>
                  <span className="font-mono text-[10px] text-right">
                    {overlaySnapshot.todayDeltaFormatted}
                    {overlayReminderConfig.hourlyBankReminderEnabled &&
                    overlayEval.hourlyRemainingSeconds > 0
                      ? ` · Próx ${formatCountdown(overlayEval.hourlyRemainingSeconds)}`
                      : ''}
                  </span>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="text-[10px] pf-text-muted truncate">
                  Próx: <strong>{miniWidgetPayload.nextPunchLabel}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => handleInitiatePunch('real')}
                  className="px-3 py-1.5 pf-btn-accent pf-control-radius text-[11px] font-extrabold cursor-pointer shrink-0"
                >
                  Bater Agora
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Persistent Lunch Notification */}
      {lunchActive && (
        <PersistentLunchNotification
          remainingSeconds={remainingSeconds}
          totalDurationSeconds={lunchDurationMinutes * 60}
          startTimeStr={lunchStartTimeStr}
          expectedEndTimeStr={expectedEndTimeStr}
          notificationStatus={notificationPermission}
          autoLunchReturnEnabled={autoPunchConfig.autoLunchReturnEnabled}
          onToggleAutoLunchReturn={() =>
            handleToggleAutoLunchReturn(!autoPunchConfig.autoLunchReturnEnabled)
          }
          onEnableNotifications={handleEnableMobileNotifications}
          onCancel={handleCancelLunch}
          onFastForwardDemo={handleFastForwardDemo}
        />
      )}

      {/* Modals (100% automation preserved) */}
      <LunchPromptModal
        isOpen={showLunchPrompt}
        registeredTime={lastPunchTime}
        durationMinutes={lunchDurationMinutes}
        autoLunchReturnEnabled={autoPunchConfig.autoLunchReturnEnabled}
        onToggleAutoLunchReturn={handleToggleAutoLunchReturn}
        onConfirmLunch={handleConfirmLunch}
        onDismiss={handleDismissLunch}
      />

      <AlarmReturnModal
        isOpen={showAlarmModal}
        onInitiatePunchAgain={handleInitiatePunchFromAlarm}
        onDismissAlarm={handleDismissAlarmOnly}
      />

      <CredentialsModal
        isOpen={showFirstSetupModal}
        onClose={() => setShowFirstSetupModal(false)}
        onSave={handleSaveCredentials}
        initialUsuario={usuario}
        initialSenha={senha}
        isFirstSetup={true}
      />

      <SettingsModal
        isOpen={showSettingsModal}
        onClose={() => {
          setVisualPreview(null);
          setShowSettingsModal(false);
        }}
        onCancel={() => {
          setVisualPreview(null);
          setShowSettingsModal(false);
        }}
        usuario={usuario}
        senha={senha}
        lunchDurationMinutes={lunchDurationMinutes}
        useSimulation={useSimulation}
        humanMode={humanMode}
        autoVisibility={autoVisibility}
        themeColor={themeColor}
        customAccentHex={customAccentHex}
        isDarkMode={isDarkMode}
        backgroundStyle={backgroundStyle}
        clockStyle={clockStyle}
        surfaceStyle={surfaceStyle}
        radiusStyle={radiusStyle}
        backdropSpeed={backdropSpeed}
        backdropInteractive={backdropInteractive}
        matrixEnabled={matrixEnabled}
        matrixOpacity={matrixOpacity}
        alarmSoundId={alarmSoundId}
        workSchedule={workSchedule}
        onPreviewVisuals={setVisualPreview}
        onSaveSettings={handleSaveSettings}
        onClearHistory={handleClearHistory}
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
        onNotificationStatusChange={(status) => setNotificationPermission(status)}
        firebaseSyncNode={
          <FirebaseSyncCard
            user={firebaseUser}
            authReady={firebaseAuthReady}
            syncStatus={firebaseSyncStatus}
            lastSyncAt={firebaseLastSyncAt}
            errorMessage={firebaseError}
            onSignIn={handleFirebaseSignIn}
            onSignOut={handleFirebaseSignOut}
            onSyncNow={handleFirebaseSyncNow}
          />
        }
      />

      <TestResultModal
        isOpen={showTestModal}
        onClose={() => setShowTestModal(false)}
        isLoading={isTestingPortal}
        progressMessage={punchProgressMessage}
        result={portalTestResult}
        onRunRealPunch={() => handleInitiatePunch('real')}
        currentUsuario={usuario}
        currentSenha={senha}
        onUpdateCredentialsAndRetry={handleUpdateCredentialsAndRetry}
        onTestHumanMode={() => handleTestPortalConnection({ forceHuman: true })}
      />

      <PortalInteractiveModal
        isOpen={showPortalInteractive}
        usuario={usuario}
        senha={senha}
        mode={portalFlowMode}
        autoVisibility={autoVisibility}
        onChangeMode={(nextMode) => setPortalFlowMode(nextMode)}
        onChangeAutoVisibility={(nextVis) => handleChangeExecutionOption(humanMode, nextVis)}
        onConfirmPunchFromX={handleConfirmPunchFromX}
        onSyncPunchesFromPortal={handleSyncPunchesFromPortal}
        onCloseWithoutSaving={() => setShowPortalInteractive(false)}
      />

      <OfflineIndicator />
    </div>
  );
}
