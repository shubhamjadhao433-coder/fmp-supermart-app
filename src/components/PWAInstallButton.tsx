import React, { useState } from 'react';
import { usePWAInstall } from './usePWAInstall.ts';
import { Download, Smartphone, X, Share } from 'lucide-react';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'full' | 'banner';
  className?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'compact',
  className = ''
}) => {
  const { isInstallable, isInstalled, isIOS, isSupported, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [isDismissed, setIsDismissed] = useState(false);

  // Show installation UI ONLY when supported and not already installed
  if (isInstalled || !isSupported || (variant === 'banner' && isDismissed)) {
    return null;
  }

  const handleTrigger = async () => {
    if (isInstallable) {
      await install();
    } else if (isIOS) {
      setShowIOSGuide(true);
    }
  };

  const renderIOSGuideModal = () => {
    if (!showIOSGuide) return null;
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
        <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl text-gray-900 border border-gray-100">
          <div className="flex items-start justify-between gap-2 mb-3">
            <div className="w-11 h-11 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <Smartphone className="w-6 h-6" />
            </div>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              aria-label="Close installation instructions"
              className="text-gray-400 hover:text-gray-600 p-1 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <h3 className="text-base font-bold text-gray-900">
            Install S Kirana on iPhone / iPad
          </h3>
          <p className="text-xs text-gray-500 mt-1">
            Follow these steps in Safari: <strong>Share → Add to Home Screen</strong>
          </p>
          <div className="mt-3 space-y-2.5 text-xs text-gray-700">
            <div className="flex items-start gap-2.5">
              <span className="font-bold text-emerald-700 bg-emerald-50 w-5 h-5 rounded-full flex items-center justify-center shrink-0">1</span>
              <p className="flex items-center gap-1 flex-wrap">
                Tap the <Share className="w-3.5 h-3.5 inline text-emerald-700" /> <strong>Share</strong> button in your Safari toolbar.
              </p>
            </div>
            <div className="flex items-start gap-2.5">
              <span className="font-bold text-emerald-700 bg-emerald-50 w-5 h-5 rounded-full flex items-center justify-center shrink-0">2</span>
              <p>Scroll down and tap <strong>Add to Home Screen</strong>.</p>
            </div>
            <div className="flex items-start gap-2.5">
              <span className="font-bold text-emerald-700 bg-emerald-50 w-5 h-5 rounded-full flex items-center justify-center shrink-0">3</span>
              <p>Tap <strong>Add</strong> in the top-right corner to install the <strong>S Kirana</strong> app.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowIOSGuide(false)}
            className="mt-5 w-full rounded-xl bg-emerald-600 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 transition shadow-sm cursor-pointer"
          >
            Got It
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

        {renderIOSGuideModal()}
      </>
    );
  }

  if (variant === 'full') {
    return (
      <>
        <button
          type="button"
          onClick={handleTrigger}
          className={`w-full p-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs shadow-sm transition flex items-center justify-between gap-2 cursor-pointer ${className}`}
        >
          <div className="flex items-center gap-2.5 text-left min-w-0">
            <div className="w-8 h-8 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
              <Download className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0">
              <div className="font-extrabold text-xs">Install S Kirana App</div>
              <div className="text-[10px] text-emerald-100 truncate">
                {isIOS ? 'Share → Add to Home Screen' : 'Install directly on your device'}
              </div>
            </div>
          </div>
          <span className="bg-white text-emerald-800 px-2.5 py-1 rounded-lg text-[11px] font-extrabold shrink-0">
            {isIOS ? 'How to Install' : 'Install'}
          </span>
        </button>

        {renderIOSGuideModal()}
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={handleTrigger}
        className={`flex items-center gap-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 active:scale-95 transition font-medium px-2 sm:px-2.5 py-1.5 text-xs shrink-0 cursor-pointer ${className}`}
        title="Install S Kirana App"
        aria-label="Install S Kirana App"
      >
        <Download className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
        <span className="font-semibold sm:hidden">Install App</span>
        <span className="font-semibold hidden sm:inline">Install S Kirana App</span>
      </button>

      {renderIOSGuideModal()}
    </>
  );
};
