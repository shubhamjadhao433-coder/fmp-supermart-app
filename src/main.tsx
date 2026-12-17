import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary, resetClientCachesAndReload } from './components/ErrorBoundary.tsx';
import './index.css';
import { registerSW } from 'virtual:pwa-register';

declare global {
  interface Window {
    __SKIRANA_MOUNTED__?: boolean;
  }
}

// Recover automatically (at most once per session) if a stale dynamic chunk fails to load after deployment
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    try {
      const key = 'skirana_chunk_reload_attempted';
      if (!sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, '1');
        void resetClientCachesAndReload();
      }
    } catch {
      window.location.reload();
    }
  });
}

// Register PWA service worker with auto-update
const updateSW = registerSW({
  onNeedRefresh() {
    console.log('S Kirana update available. Auto-updating...');
    updateSW(true);
  },
  onOfflineReady() {
    console.log('S Kirana is ready to work offline.');
  },
  onRegistered(r) {
    console.log('S Kirana PWA Service Worker successfully registered:', r?.scope);
  },
  onRegisterError(error) {
    console.warn('PWA Service Worker registration warning:', error);
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js', { scope: '/' })
        .then(reg => console.log('Fallback SW registered at:', reg.scope))
        .catch(e => console.warn('Fallback SW registration error:', e));
    }
  }
});

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
  window.__SKIRANA_MOUNTED__ = true;
}
