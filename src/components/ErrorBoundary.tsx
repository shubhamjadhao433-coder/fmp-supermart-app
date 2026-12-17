import React from 'react';
import { RefreshCw, AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  resettingCache: boolean;
}

const STORAGE_KEYS_TO_RESET = [
  'skirana_cart',
  'fmp_supermart_cart',
  's_kirana_user',
  'fmp_supermart_user',
  's_kirana_customer_location',
  'fmp_customer_location',
  's_kirana_token',
  'fmp_supermart_token'
];

export async function resetClientCachesAndReload(): Promise<void> {
  try {
    for (const key of STORAGE_KEYS_TO_RESET) {
      try {
        localStorage.removeItem(key);
        sessionStorage.removeItem(key);
      } catch {
        // ignore storage errors
      }
    }

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations().catch(() => []);
      await Promise.all(regs.map(reg => reg.unregister().catch(() => false)));
    }

    if (typeof window !== 'undefined' && 'caches' in window) {
      const keys = await window.caches.keys().catch(() => []);
      await Promise.all(keys.map(k => window.caches.delete(k).catch(() => false)));
    }
  } finally {
    window.location.reload();
  }
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      resettingCache: false
    };
  }

  static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
    const message =
      error instanceof Error
        ? error.message
        : typeof error === 'string'
        ? error
        : 'An unexpected rendering error occurred.';
    return {
      hasError: true,
      errorMessage: message
    };
  }

  componentDidCatch(error: unknown, errorInfo: React.ErrorInfo): void {
    console.error('S Kirana UI ErrorBoundary caught error:', error, errorInfo);
  }

  handleReload = (): void => {
    window.location.reload();
  };

  handleResetAndReload = async (): Promise<void> => {
    this.setState({ resettingCache: true });
    await resetClientCachesAndReload();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4 font-sans text-gray-900">
        <div className="max-w-md w-full bg-white rounded-3xl border border-gray-200 shadow-lg p-6 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-7 h-7" />
          </div>

          <div className="space-y-1.5">
            <h1 className="text-lg font-black text-gray-900">S Kirana Needed a Quick Refresh</h1>
            <p className="text-xs text-gray-600 leading-relaxed">
              Something interrupted the screen while loading. Tap below to refresh or reset saved browser cache.
            </p>
          </div>

          {this.state.errorMessage && (
            <div className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-[11px] text-gray-600 break-words">
              {this.state.errorMessage}
            </div>
          )}

          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleReload}
              disabled={this.state.resettingCache}
              className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-extrabold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Reload S Kirana</span>
            </button>

            <button
              type="button"
              onClick={this.handleResetAndReload}
              disabled={this.state.resettingCache}
              className="w-full py-2.5 px-4 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-xl font-bold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <RotateCcw className="w-4 h-4" />
              <span>{this.state.resettingCache ? 'Clearing Cache...' : 'Reset App Cache & Reload'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
