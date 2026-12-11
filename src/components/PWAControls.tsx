import React, { useState } from 'react';
import { Download, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall.ts';

interface PWAInstallButtonProps {
  storeName: string;
  variant?: 'compact' | 'card';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  storeName,
  variant = 'compact',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowGuide(true);
    }
  };

  const isInsecureHttp =
    typeof window !== 'undefined' &&
    window.location.protocol === 'http:' &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1';

  return (
    <>
      {variant === 'card' ? (
        <div className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="h-11 w-11 rounded-xl flex items-center justify-center shrink-0 text-white"
              style={{ backgroundColor: 'var(--brand-accent)' }}
            >
              <Smartphone className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#1C1917] dark:text-neutral-100 truncate">
                Install {storeName} App
              </p>
              <p className="text-xs text-[#6B6560] dark:text-neutral-400">
                Add to your Android or iPhone home screen for instant ordering
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClick}
            className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-opacity hover:opacity-90 cursor-pointer"
            style={{ backgroundColor: 'var(--brand-accent)' }}
          >
            {isInstallable ? 'Install Now' : 'How to Install'}
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-semibold text-[#1C1917] dark:text-neutral-100 hover:bg-[#F3EFEA] dark:hover:bg-neutral-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" style={{ color: 'var(--brand-accent)' }} />
          Install App
        </button>
      )}

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white dark:bg-neutral-900 border border-[#E7E2DC] dark:border-neutral-800 p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="font-display text-lg font-semibold text-[#1C1917] dark:text-neutral-100">
                  Install {storeName} on your phone
                </h3>
                <p className="mt-1 text-xs text-[#6B6560] dark:text-neutral-400">
                  Runs full-screen from your home screen with offline menu access.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install instructions"
                className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#6B6560] hover:bg-[#F3EFEA] dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 space-y-4 text-sm text-[#3F3A36] dark:text-neutral-200">
              {isIOS ? (
                <div className="space-y-3">
                  <div className="flex items-start gap-3">
                    <span className="font-mono-num text-xs font-semibold text-[#6B6560] mt-0.5">01</span>
                    <p>
                      Tap the <span className="inline-flex items-center gap-1 font-semibold"><Share className="h-3.5 w-3.5 inline" /> Share</span> button in Safari&apos;s bottom toolbar.
                    </p>
                  </div>
                  <div className="flex items-start gap-3">
                    <span className="font-mono-num text-xs font-semibold text-[#6B6560] mt-0.5">02</span>
                    <p>Scroll down and tap <strong>Add to Home Screen</strong>.</p>
                  </div>
                  <div className="flex items-start gap-3">
                    <span className="font-mono-num text-xs font-semibold text-[#6B6560] mt-0.5">03</span>
                    <p>Tap <strong>Add</strong> in the top-right corner to launch as a native-style app.</p>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-start gap-3">
                    <span className="font-mono-num text-xs font-semibold text-[#6B6560] mt-0.5">01</span>
                    <p>
                      <strong>Android (Chrome / Edge):</strong> Open the browser menu (three dots) and tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.
                    </p>
                  </div>
                  <div className="flex items-start gap-3">
                    <span className="font-mono-num text-xs font-semibold text-[#6B6560] mt-0.5">02</span>
                    <p>
                      <strong>Desktop (Chrome / Edge):</strong> Click the <strong>Install</strong> icon in the address bar or open browser menu &rarr; <strong>Install {storeName}</strong>.
                    </p>
                  </div>
                  <div className="flex items-start gap-3">
                    <span className="font-mono-num text-xs font-semibold text-[#6B6560] mt-0.5">03</span>
                    <p>
                      <strong>iPhone / iPad (Safari):</strong> Tap the <strong>Share</strong> icon and choose <strong>Add to Home Screen</strong>.
                    </p>
                  </div>
                </div>
              )}
              {isInsecureHttp && (
                <p className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                  Note: One-tap app installation requires hosting over <strong>HTTPS</strong>.
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-6 w-full min-h-[44px] rounded-xl text-sm font-semibold text-white transition-opacity hover:opacity-90 cursor-pointer"
              style={{ backgroundColor: 'var(--brand-accent)' }}
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-20 md:bottom-4 left-4 right-4 md:right-auto z-50 flex items-center gap-2.5 rounded-xl bg-amber-600 px-4 py-2.5 text-xs font-semibold text-white shadow-lg"
    >
      <WifiOff className="h-4 w-4 shrink-0" />
      <span>Offline mode — browsing cached menu. Reconnect to place orders.</span>
    </div>
  );
};
