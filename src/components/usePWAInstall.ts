import { useEffect, useState, useCallback } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

function detectStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true ||
    document.referrer.includes('android-app://')
  );
}

function detectIOSDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent.toLowerCase();
  return (
    /iphone|ipad|ipod/.test(ua) ||
    (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1)
  );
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

  const mediaQuery = window.matchMedia('(display-mode: standalone)');
  const onDisplayModeChange = (e: MediaQueryListEvent) => {
    if (e.matches) {
      installedStore = true;
      deferredPromptStore = null;
      notifyListeners();
    }
  };
  if (typeof mediaQuery.addEventListener === 'function') {
    mediaQuery.addEventListener('change', onDisplayModeChange);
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
