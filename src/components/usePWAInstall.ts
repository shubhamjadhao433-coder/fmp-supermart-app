import { useEffect, useState, useCallback } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __SKIRANA_DEFERRED_INSTALL_PROMPT__?: BeforeInstallPromptEvent | null;
    __SKIRANA_APP_INSTALLED__?: boolean;
  }
}

export interface PWAPlatformInfo {
  isIOS: boolean;
  isAndroid: boolean;
  isSafari: boolean;
  isInAppBrowser: boolean;
  isSecure: boolean;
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
    if (window.__SKIRANA_APP_INSTALLED__) return true;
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

function detectPlatformInfo(): PWAPlatformInfo {
  try {
    if (typeof window === 'undefined' || !window.navigator) {
      return {
        isIOS: false,
        isAndroid: false,
        isSafari: false,
        isInAppBrowser: false,
        isSecure: true
      };
    }
    const ua = String(window.navigator.userAgent || '');
    const uaLower = ua.toLowerCase();
    const isIOS =
      /iphone|ipad|ipod/.test(uaLower) ||
      (window.navigator.platform === 'MacIntel' && Number(window.navigator.maxTouchPoints || 0) > 1);
    const isAndroid = /android/.test(uaLower);
    const isSafari =
      /safari/.test(uaLower) &&
      !/crios|fxios|edgios|chrome|chromium|android|opr|opera/.test(uaLower);
    const isInAppBrowser =
      /fban|fbav|instagram|line\/|micromessenger|wv\b|snapchat|twitter|linkedinapp/i.test(ua) ||
      Boolean(isAndroid && /; wv\)/.test(uaLower));
    const isSecure = Boolean(window.isSecureContext);
    return { isIOS, isAndroid, isSafari, isInAppBrowser, isSecure };
  } catch {
    return {
      isIOS: false,
      isAndroid: false,
      isSafari: false,
      isInAppBrowser: false,
      isSecure: true
    };
  }
}

// Module-level store so early beforeinstallprompt events (before React mounts) are never lost
// and all PWAInstallButton instances stay synchronized.
let deferredPromptStore: BeforeInstallPromptEvent | null =
  typeof window !== 'undefined' && window.__SKIRANA_DEFERRED_INSTALL_PROMPT__
    ? window.__SKIRANA_DEFERRED_INSTALL_PROMPT__
    : null;
let installedStore: boolean = detectStandaloneMode();
let promptDismissedOnce = false;
const listeners = new Set<() => void>();
let globalListenersAttached = false;

function notifyListeners() {
  listeners.forEach(fn => fn());
}

function syncFromWindowBootstrap() {
  if (typeof window === 'undefined') return;
  if (window.__SKIRANA_DEFERRED_INSTALL_PROMPT__ && !deferredPromptStore) {
    deferredPromptStore = window.__SKIRANA_DEFERRED_INSTALL_PROMPT__;
  }
  installedStore = detectStandaloneMode();
}

function attachGlobalPWAListeners() {
  if (typeof window === 'undefined' || globalListenersAttached) return;
  globalListenersAttached = true;

  try {
    syncFromWindowBootstrap();

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      deferredPromptStore = e as BeforeInstallPromptEvent;
      window.__SKIRANA_DEFERRED_INSTALL_PROMPT__ = deferredPromptStore;
      installedStore = detectStandaloneMode();
      notifyListeners();
    };

    const handleCustomEarlyPrompt = () => {
      syncFromWindowBootstrap();
      notifyListeners();
    };

    const handleAppInstalled = () => {
      installedStore = true;
      deferredPromptStore = null;
      window.__SKIRANA_DEFERRED_INSTALL_PROMPT__ = null;
      window.__SKIRANA_APP_INSTALLED__ = true;
      notifyListeners();
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('skirana:beforeinstallprompt', handleCustomEarlyPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener('skirana:appinstalled', handleAppInstalled);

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
  const [platform, setPlatform] = useState<PWAPlatformInfo>(() => detectPlatformInfo());

  useEffect(() => {
    attachGlobalPWAListeners();
    syncFromWindowBootstrap();
    setPlatform(detectPlatformInfo());

    const sync = () => setTick(t => t + 1);
    listeners.add(sync);
    sync();

    return () => {
      listeners.delete(sync);
    };
  }, []);

  const install = useCallback(async (): Promise<{ outcome: 'accepted' | 'dismissed' | 'unavailable' }> => {
    syncFromWindowBootstrap();
    const promptEvent = deferredPromptStore;
    if (!promptEvent) {
      return { outcome: 'unavailable' };
    }
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      deferredPromptStore = null;
      window.__SKIRANA_DEFERRED_INSTALL_PROMPT__ = null;
      if (outcome === 'accepted') {
        installedStore = true;
        window.__SKIRANA_APP_INSTALLED__ = true;
        notifyListeners();
        return { outcome: 'accepted' };
      }
      promptDismissedOnce = true;
      notifyListeners();
      return { outcome: 'dismissed' };
    } catch {
      deferredPromptStore = null;
      window.__SKIRANA_DEFERRED_INSTALL_PROMPT__ = null;
      notifyListeners();
      return { outcome: 'unavailable' };
    }
  }, []);

  const isInstallable = Boolean(deferredPromptStore) && !installedStore;
  const isInstalled = installedStore;
  const isIOS = platform.isIOS;
  const isSupported = !isInstalled && (isInstallable || isIOS);

  return {
    isInstallable,
    isInstalled,
    isIOS,
    isSupported,
    promptDismissedOnce,
    platform,
    install,
    deferredPrompt: deferredPromptStore
  };
}
