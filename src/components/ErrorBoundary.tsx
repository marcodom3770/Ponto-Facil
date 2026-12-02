import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  friendlyMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    friendlyMessage: '',
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let friendlyMessage = 'Ocorreu um erro inesperado ao sincronizar os dados do aplicativo.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string };
      if (parsed?.error) {
        if (/permission|insufficient/i.test(parsed.error)) {
          friendlyMessage =
            'Permissão negada no Firebase Firestore. Verifique se sua conta Google está conectada e autorizada.';
        } else {
          friendlyMessage = parsed.error;
        }
      }
    } catch {
      if (error.message) {
        friendlyMessage = error.message;
      }
    }
    return { hasError: true, friendlyMessage };
  }

  public componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('App ErrorBoundary caught error:', error, info);
  }

  private handleRecover = () => {
    this.setState({ hasError: false, friendlyMessage: '' });
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-zinc-950 text-zinc-100 p-6">
          <div className="max-w-md w-full bg-zinc-900 border border-rose-500/40 rounded-2xl p-6 space-y-4 shadow-2xl">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-rose-500/15 text-rose-400">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold">Algo deu errado na interface</h2>
                <p className="text-xs text-zinc-400">Seus dados locais continuam salvos.</p>
              </div>
            </div>
            <p className="text-xs text-rose-200 bg-rose-950/40 border border-rose-500/30 rounded-xl p-3">
              {this.state.friendlyMessage}
            </p>
            <div className="flex items-center gap-2 justify-end">
              <button
                type="button"
                onClick={this.handleRecover}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-400 text-zinc-950 text-xs font-extrabold cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Tentar Novamente</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
