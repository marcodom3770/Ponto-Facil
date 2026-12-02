import React from 'react';
import { Cloud, CloudOff, LogIn, LogOut, RefreshCw, CheckCircle2, AlertCircle } from 'lucide-react';
import type { User } from 'firebase/auth';

interface FirebaseSyncCardProps {
  user: User | null;
  authReady: boolean;
  syncStatus: 'idle' | 'syncing' | 'synced' | 'error';
  lastSyncAt: number | null;
  errorMessage: string | null;
  onSignIn: () => void;
  onSignOut: () => void;
  onSyncNow: () => void;
}

export const FirebaseSyncCard: React.FC<FirebaseSyncCardProps> = ({
  user,
  authReady,
  syncStatus,
  lastSyncAt,
  errorMessage,
  onSignIn,
  onSignOut,
  onSyncNow,
}) => {
  const lastSyncLabel = lastSyncAt
    ? new Date(lastSyncAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    : null;

  return (
    <div
      data-testid="firebase-sync-card"
      className="pf-surface-muted p-4 sm:p-5 rounded-2xl border pf-border space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div
            className={`p-2 rounded-xl ${
              user ? 'bg-emerald-500/15 text-emerald-500' : 'pf-bg-accent-soft pf-text-accent'
            }`}
          >
            {user ? <Cloud className="w-4 h-4" /> : <CloudOff className="w-4 h-4" />}
          </div>
          <div>
            <h4 className="text-xs font-extrabold uppercase tracking-wider">
              Sincronização na Nuvem (Firebase)
            </h4>
            <p className="text-[11px] pf-text-muted">
              {user
                ? `Conectado como ${user.displayName || user.email || 'Usuário Google'}`
                : 'Entre com Google para salvar histórico, escala e programações em todos os seus aparelhos.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!authReady ? (
            <span className="text-[11px] pf-text-muted font-semibold px-2.5 py-1 rounded-lg pf-surface border pf-border">
              Verificando sessão...
            </span>
          ) : user ? (
            <>
              <button
                type="button"
                onClick={onSyncNow}
                disabled={syncStatus === 'syncing'}
                className="inline-flex items-center gap-1.5 px-3 py-2 pf-btn-accent rounded-xl text-xs font-extrabold cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`} />
                <span>{syncStatus === 'syncing' ? 'Sincronizando...' : 'Sincronizar Agora'}</span>
              </button>
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex items-center gap-1.5 px-3 py-2 pf-surface border pf-border hover:pf-border-accent rounded-xl text-xs font-bold cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5 pf-text-muted" />
                <span>Sair</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 pf-btn-accent rounded-xl text-xs font-extrabold cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Entrar com Google</span>
            </button>
          )}
        </div>
      </div>

      {user && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1 border-t pf-border">
          <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-semibold">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>
              Firestore ativo ({user.email})
              {lastSyncLabel ? ` · Última sincronia às ${lastSyncLabel}` : ''}
            </span>
          </span>
          <span className="pf-text-muted text-[10px]">
            Suas senhas do portal ficam apenas no seu aparelho
          </span>
        </div>
      )}

      {errorMessage && (
        <div className="flex items-start gap-2 p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-[11px] text-rose-500 font-medium">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{errorMessage}</span>
        </div>
      )}
    </div>
  );
};
