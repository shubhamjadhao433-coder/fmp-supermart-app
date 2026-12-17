import { useEffect, useState, useCallback } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

function safeMatchMedia(query: string): MediaQueryList | null {
  try {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return null;
    }
    return window.matchMedia(query) || null;
  } catch {
    return null;
  }
}

function detectStandaloneMode(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    const mqStandalone = safeMatchMedia('(display-mode: standalone)');
    const mqMinimal = safeMatchMedia('(display-mode: minimal-ui)');
    return (
      Boolean(mqStandalone && mqStandalone.matches) ||
      Boolean(mqMinimal && mqMinimal.matches) ||
      (window.navigator as unknown as { standalone?: boolean })?.standalone === true ||
      (typeof document !== 'undefined' && typeof document.referrer === 'string' && document.referrer.includes('android-app://'))
    );
  } catch {
    return false;
  }
}

function detectIOSDevice(): boolean {
  try {
    if (typeof window === 'undefined' || !window.navigator) return false;
    const ua = String(window.navigator.userAgent || '').toLowerCase();
    return (
      /iphone|ipad|ipod/.test(ua) ||
      (window.navigator.platform === 'MacIntel' && Number(window.navigator.maxTouchPoints || 0) > 1)
    );
  } catch {
    return false;
  }
}

// Module-level store so early beforeinstallprompt events (before React mounts) are never lost
// and all PWAInstallButton instances stay synchronized.
let deferredPromptStore: BeforeInstallPromptEvent | null = null;
let installedStore: boolean = detectStandaloneMode();
const listeners = new Set<() => void>();
let globalListenersAttached = false;

function notifyListeners() {
  listeners.forEach(fn => fn());
}

function attachGlobalPWAListeners() {
  if (typeof window === 'undefined' || globalListenersAttached) return;
  globalListenersAttached = true;

  try {
    installedStore = detectStandaloneMode();

    window.addEventListener('beforeinstallprompt', (e: Event) => {
      e.preventDefault();
      deferredPromptStore = e as BeforeInstallPromptEvent;
      installedStore = detectStandaloneMode();
      notifyListeners();
    });

    window.addEventListener('appinstalled', () => {
      installedStore = true;
      deferredPromptStore = null;
      notifyListeners();
    });

    const mediaQuery = safeMatchMedia('(display-mode: standalone)');
    if (mediaQuery) {
      const onDisplayModeChange = (e: MediaQueryListEvent) => {
        if (e.matches) {
          installedStore = true;
          deferredPromptStore = null;
          notifyListeners();
        }
      };
      if (typeof mediaQuery.addEventListener === 'function') {
        mediaQuery.addEventListener('change', onDisplayModeChange);
      } else if (typeof (mediaQuery as unknown as { addListener?: (fn: (e: MediaQueryListEvent) => void) => void }).addListener === 'function') {
        (mediaQuery as unknown as { addListener: (fn: (e: MediaQueryListEvent) => void) => void }).addListener(onDisplayModeChange);
      }
    }
  } catch {
    // Ignore restricted WebView environments where matchMedia/PWA events are unavailable
  }
}

attachGlobalPWAListeners();

export function usePWAInstall() {
  const [, setTick] = useState(0);
  const [isIOS, setIsIOS] = useState<boolean>(() => detectIOSDevice());

  useEffect(() => {
    attachGlobalPWAListeners();
    setIsIOS(detectIOSDevice());

    const sync = () => setTick(t => t + 1);
    listeners.add(sync);
    sync();

    return () => {
      listeners.delete(sync);
    };
  }, []);

  const install = useCallback(async () => {
    if (!deferredPromptStore) {
      return false;
    }
    const promptEvent = deferredPromptStore;
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === 'accepted') {
        installedStore = true;
        deferredPromptStore = null;
        notifyListeners();
        return true;
      }
      deferredPromptStore = null;
      notifyListeners();
      return false;
    } catch {
      deferredPromptStore = null;
      notifyListeners();
      return false;
    }
  }, []);

  const isInstallable = Boolean(deferredPromptStore) && !installedStore;
  const isInstalled = installedStore;
  const isSupported = !isInstalled && (isInstallable || isIOS);

  return {
    isInstallable,
    isInstalled,
    isIOS,
    isSupported,
    install,
    deferredPrompt: deferredPromptStore
  };
}
