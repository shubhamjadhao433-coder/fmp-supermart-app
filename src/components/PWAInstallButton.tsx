import React, { useState } from 'react';
import { usePWAInstall } from './usePWAInstall.ts';
import { Download, Smartphone, X, Share, Info, CheckCircle2, MoreVertical } from 'lucide-react';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'full' | 'banner';
  className?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'compact',
  className = ''
}) => {
  const { isInstallable, isInstalled, isIOS, platform, promptDismissedOnce, install } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [installFeedback, setInstallFeedback] = useState<'dismissed' | 'unavailable' | null>(null);
  const [isDismissed, setIsDismissed] = useState(false);

  // Never show an install button if the app is already running as an installed standalone PWA
  if (isInstalled || (variant === 'banner' && isDismissed)) {
    return null;
  }

  // Keep the promotional top banner subtle: only auto-banner when native prompt or iOS install is directly applicable
  if (variant === 'banner' && !isInstallable && !isIOS) {
    return null;
  }

  const handleTrigger = async () => {
    setInstallFeedback(null);
    if (isInstallable) {
      const result = await install();
      if (result.outcome === 'dismissed') {
        setInstallFeedback('dismissed');
        setShowGuideModal(true);
      } else if (result.outcome === 'unavailable') {
        setInstallFeedback('unavailable');
        setShowGuideModal(true);
      }
      return;
    }

    setInstallFeedback(isIOS && platform.isSafari ? null : 'unavailable');
    setShowGuideModal(true);
  };

  const renderInstallGuideModal = () => {
    if (!showGuideModal) return null;

    const showIOSSafariSteps = isIOS && platform.isSafari;

    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="skirana-pwa-install-title"
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      >
        <div className="w-full max-w-sm rounded-2xl bg-white p-5 sm:p-6 shadow-2xl text-gray-900 border border-gray-100 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="w-11 h-11 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <Smartphone className="w-6 h-6" />
            </div>
            <button
              type="button"
              onClick={() => setShowGuideModal(false)}
              aria-label="Close installation instructions"
              className="text-gray-400 hover:text-gray-600 p-1 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div>
            <h3 id="skirana-pwa-install-title" className="text-base font-bold text-gray-900">
              {showIOSSafariSteps
                ? 'Install S Kirana on iPhone / iPad'
                : 'Install S Kirana Web App (PWA)'}
            </h3>
            <p className="text-xs text-gray-600 mt-1 leading-relaxed">
              {showIOSSafariSteps
                ? 'Follow these steps in Safari: Share → Add to Home Screen.'
                : !platform.isSecure
                ? 'One-click browser installation requires an HTTPS connection. On the live HTTPS site you can install directly without downloading any ZIP or APK.'
                : platform.isInAppBrowser
                ? 'In-app browsers (WhatsApp, Instagram, Facebook) block direct app installation.'
                : installFeedback === 'dismissed' || promptDismissedOnce
                ? 'You dismissed the automatic install prompt, or your browser needs manual confirmation.'
                : 'Automatic one-click install prompt is not active in this browser right now. You can still install S Kirana directly from your browser menu.'}
            </p>
          </div>

          {showIOSSafariSteps ? (
            <div className="space-y-2.5 text-xs text-gray-700 bg-gray-50 p-3 rounded-xl border border-gray-100">
              <div className="flex items-start gap-2.5">
                <span className="font-bold text-emerald-700 bg-emerald-100 w-5 h-5 rounded-full flex items-center justify-center shrink-0">1</span>
                <p className="flex items-center gap-1 flex-wrap">
                  Tap the <Share className="w-3.5 h-3.5 inline text-emerald-700" /> <strong>Share</strong> button in your Safari toolbar.
                </p>
              </div>
              <div className="flex items-start gap-2.5">
                <span className="font-bold text-emerald-700 bg-emerald-100 w-5 h-5 rounded-full flex items-center justify-center shrink-0">2</span>
                <p>Scroll down and tap <strong>Add to Home Screen</strong>.</p>
              </div>
              <div className="flex items-start gap-2.5">
                <span className="font-bold text-emerald-700 bg-emerald-100 w-5 h-5 rounded-full flex items-center justify-center shrink-0">3</span>
                <p>Tap <strong>Add</strong> in the top-right corner to place <strong>S Kirana</strong> on your home screen.</p>
              </div>
            </div>
          ) : isIOS ? (
            <div className="space-y-2 text-xs text-gray-700 bg-gray-50 p-3 rounded-xl border border-gray-100">
              <p className="font-semibold text-gray-900">To install on iPhone / iPad:</p>
              <p>1. Open this website in <strong>Apple Safari</strong> (iOS restricts Home Screen PWA installation to Safari).</p>
              <p>2. Tap <strong>Share → Add to Home Screen → Add</strong>.</p>
            </div>
          ) : platform.isInAppBrowser ? (
            <div className="space-y-2 text-xs text-gray-700 bg-amber-50 p-3 rounded-xl border border-amber-200">
              <p className="font-semibold text-amber-950">Open in Chrome or Safari first:</p>
              <p>1. Tap the <strong>⋮</strong> or <strong>•••</strong> menu at the corner of this window.</p>
              <p>2. Choose <strong>Open in Chrome</strong> (Android) or <strong>Open in Safari</strong> (iPhone).</p>
              <p>3. Tap <strong>Install S Kirana App</strong> once opened in your main browser.</p>
            </div>
          ) : platform.isAndroid ? (
            <div className="space-y-2 text-xs text-gray-700 bg-gray-50 p-3 rounded-xl border border-gray-100">
              <div className="flex items-start gap-2">
                <span className="font-bold text-emerald-700 bg-emerald-100 w-5 h-5 rounded-full flex items-center justify-center shrink-0">1</span>
                <p className="flex items-center gap-1 flex-wrap">
                  Open this site in <strong>Google Chrome</strong> and tap <MoreVertical className="w-3.5 h-3.5 inline text-gray-700" /> <strong>Menu</strong> at the top-right.
                </p>
              </div>
              <div className="flex items-start gap-2">
                <span className="font-bold text-emerald-700 bg-emerald-100 w-5 h-5 rounded-full flex items-center justify-center shrink-0">2</span>
                <p>Tap <strong>Add to Home screen</strong> or <strong>Install app</strong>.</p>
              </div>
              <div className="flex items-start gap-2">
                <span className="font-bold text-emerald-700 bg-emerald-100 w-5 h-5 rounded-full flex items-center justify-center shrink-0">3</span>
                <p>Tap <strong>Install</strong> to add S Kirana to your Android launcher.</p>
              </div>
            </div>
          ) : (
            <div className="space-y-2 text-xs text-gray-700 bg-gray-50 p-3 rounded-xl border border-gray-100">
              <p className="font-semibold text-gray-900">Install on Desktop Browser:</p>
              <p>• In <strong>Chrome or Edge</strong>, click the <strong>Install S Kirana</strong> icon in the right side of the address bar (or Menu <strong>⋮ → Install page as app</strong>).</p>
              <p>• In browsers without PWA install support (such as Firefox or macOS Safari), use Chrome/Edge to install or bookmark this page for quick access.</p>
            </div>
          )}

          <div className="flex items-start gap-2 text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl p-2.5">
            <Info className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <span>
              Installs cleanly as an official <strong>PWA Web App</strong> directly from your browser — no ZIP file or manual APK download required.
            </span>
          </div>

          <button
            type="button"
            onClick={() => setShowGuideModal(false)}
            className="w-full rounded-xl bg-emerald-600 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 transition shadow-sm cursor-pointer flex items-center justify-center gap-1.5"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>Got It</span>
          </button>
        </div>
      </div>
    );
  };

  if (variant === 'banner') {
    return (
      <>
        <div className={`relative bg-emerald-700 text-white px-4 py-2.5 rounded-xl shadow-md flex items-center justify-between gap-3 ${className}`}>
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-white/10 flex items-center justify-center shrink-0 border border-white/20">
              <Smartphone className="w-5 h-5 text-emerald-200" />
            </div>
            <div className="min-w-0">
              <h4 className="text-xs font-bold leading-tight truncate">Install S Kirana App</h4>
              <p className="text-[10px] text-emerald-100 leading-tight truncate">
                {isIOS ? 'Safari: Share → Add to Home Screen' : 'Quick neighborhood grocery ordering on your home screen'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleTrigger}
              data-testid="pwa-install-banner-btn"
              className="bg-white text-emerald-800 text-xs font-bold px-3 py-1.5 rounded-lg shadow-sm hover:bg-emerald-50 active:scale-95 transition flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Install S Kirana App</span>
            </button>
            <button
              type="button"
              onClick={() => setIsDismissed(true)}
              className="text-white/70 hover:text-white p-1 cursor-pointer"
              aria-label="Dismiss install banner"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {renderInstallGuideModal()}
      </>
    );
  }

  if (variant === 'full') {
    return (
      <>
        <button
          type="button"
          onClick={handleTrigger}
          data-testid="pwa-install-full-btn"
          className={`w-full p-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs shadow-sm transition flex items-center justify-between gap-2 cursor-pointer ${className}`}
        >
          <div className="flex items-center gap-2.5 text-left min-w-0">
            <div className="w-8 h-8 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
              <Download className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0">
              <div className="font-extrabold text-xs">Install S Kirana App</div>
              <div className="text-[10px] text-emerald-100 truncate">
                {isInstallable
                  ? 'Add directly to your device home screen'
                  : isIOS
                  ? 'Share → Add to Home Screen'
                  : 'Install as a lightweight PWA web app'}
              </div>
            </div>
          </div>
          <span className="bg-white text-emerald-800 px-2.5 py-1 rounded-lg text-[11px] font-extrabold shrink-0">
            {isInstallable ? 'Install' : 'How to Install'}
          </span>
        </button>

        {renderInstallGuideModal()}
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={handleTrigger}
        data-testid="pwa-install-compact-btn"
        className={`flex items-center gap-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 active:scale-95 transition font-medium px-2 sm:px-2.5 py-1.5 text-xs shrink-0 cursor-pointer ${className}`}
        title="Install S Kirana App"
        aria-label="Install S Kirana App"
      >
        <Download className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
        <span className="font-semibold sm:hidden">Install App</span>
        <span className="font-semibold hidden sm:inline">Install S Kirana App</span>
      </button>

      {renderInstallGuideModal()}
    </>
  );
};
