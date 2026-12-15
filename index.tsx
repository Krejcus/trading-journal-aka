// Náhled vzhledu jen pro čtení (jen vývojový běh) — musí zůstat prvním importem.
import './lib/previewReadOnlyBoot';
import React, { useState, useEffect } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { registerSW } from 'virtual:pwa-register';
import { UpdateBanner } from './components/UpdateBanner';
import { ErrorBoundary } from './components/ErrorBoundary';
import { isNativeBuild } from './utils/runtimeConfig';
import { registerNativeOAuthCallback } from './services/nativeOAuth';
import { registerNativeNotificationActions } from './services/nativeNotifications';
import NativePrivacyGate from './components/NativePrivacyGate';
import { setNativeShellTabBarHidden } from './utils/nativeShell';
const DrawingMigrationPrompt = React.lazy(() => import('./components/DrawingMigrationPrompt'));
import { parseSnapshotRenderParams } from './lib/snapshotRender';
import { perfMark, startJankMonitor } from './lib/perfTrace';
import { refreshFailedAssets, shouldReloadForStaleChunk } from './lib/navigationRestore';
perfMark('boot:js-eval');
startJankMonitor();

// Vykreslovací stránka automatických snímků (skrytý prohlížeč workeru): jen
// graf obchodu, bez appky, service workeru a jeho dialogu o nové verzi.
const snapshotRenderParams = parseSnapshotRenderParams(window.location.search);
const SnapshotRenderPage = React.lazy(() => import('./components/SnapshotRenderPage'));

// iOS PWA (přidáno na plochu) detekce — `@media (display-mode: standalone)` je na
// iOS nespolehlivá, proto přidáme třídu i přes navigator.standalone (legacy iOS API).
// CSS pak vypne rozbitý backdrop-filter podle `.pwa-standalone`.
if (
  (window.navigator as any).standalone === true ||
  window.matchMedia('(display-mode: standalone)').matches
) {
  document.documentElement.classList.add('pwa-standalone');
}

if (isNativeBuild) {
  // Full-bleed native canvas: fullscreen overlays may paint behind the iOS
  // status bar, while App applies safe-area padding to ordinary content.
  const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (viewport && !viewport.content.includes('viewport-fit=cover')) {
    viewport.content = `${viewport.content}, viewport-fit=cover`;
  }
  document.documentElement.classList.add('native-shell');
  void registerNativeOAuthCallback().catch(error => {
    console.error('[Native bootstrap] OAuth callback registration failed:', error);
  });
  void registerNativeNotificationActions().catch(error => {
    console.error('[Native bootstrap] Notification action registration failed:', error);
  });
  // Spárování telefonu s Macem po přeinstalování appky: z Klíčenky zpět do běžného úložiště (párovat znovu netřeba).
  void import('./lib/rithmicDeviceLink').then(({ restoreRithmicDeviceLink }) => restoreRithmicDeviceLink()).catch(() => undefined);
}

// Liquid-glass LUPA (backdrop-filter: url(#svg displacement)) funguje JEN v Chromiu —
// Safari i Firefox to nerenderují (WebKit bug #245510), navíc @supports test obelstí
// (přes -webkit- projde, ale nevykreslí → placatý header). navigator.userAgentData
// existuje pouze v Chromiu → spolehlivý proxy. Bez něj zůstane blur frosted fallback.
if ((navigator as any).userAgentData?.brands?.some((b: any) => /Chromium/i.test(b.brand))) {
  document.documentElement.classList.add('backdrop-svg-ok');
}

// Po deployi chybí staré lazy chunky (Vercel servíruje jen nový build): jeden
// reload načte novou verzi a otevřená stránka zůstane (sessionStorage).
window.addEventListener('vite:preloadError', (event) => {
  if (!shouldReloadForStaleChunk(Date.now())) return;
  event.preventDefault();
  // 404 z okna nasazení má v cache „immutable“ — bez přepsání by ji reload vrátil znovu.
  const payload = (event as Event & { payload?: unknown }).payload;
  const errorText = payload instanceof Error ? payload.message : null;
  void refreshFailedAssets(performance.getEntriesByType('resource') as PerformanceResourceTiming[], errorText, (url, init) => fetch(url, init))
    .catch(() => 0)
    .finally(() => window.location.reload());
});

// State for update banner
let showUpdateBanner = false;
let updateSWCallback: ((reloadPage?: boolean) => Promise<void>) | null = null;
let forceUpdate = false;

// Register Service Worker for PWA offline support — JEN V PRODUKCI.
// V dev (vč. testu PWA na ploše přes LAN) SW jen kešuje a brání aktualizacím,
// takže ho nejen neregistrujeme, ale i odregistrujeme případný starý + smažeme cache.
let updateSW: ((reloadPage?: boolean) => Promise<void>) | undefined;
if (snapshotRenderParams) {
  // Stránka snímku service worker neregistruje ani neruší (běžné cache appky nechá být).
} else if (import.meta.env.PROD && !isNativeBuild) {
  updateSW = registerSW({
    onNeedRefresh() {
      console.log('[PWA] New version available!');
      alert("K dispozici je nová verze aplikace. Aktualizuji...");
      updateSW?.(true);
    },
    onOfflineReady() {
      console.log('[PWA] App ready to work offline!');
    },
    onRegisteredSW(swUrl, registration) {
      console.log('[PWA] Service Worker registered:', swUrl);
      if (registration) {
        registration.update();
        // Po návratu k panelu (po delší době) hned zkontrolovat novou verzi —
        // případný reload proběhne hned, ne až po pár kliknutích. Otevřená
        // stránka reload přežije (lib/navigationRestore).
        let hiddenAt = 0;
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
          if (hiddenAt && Date.now() - hiddenAt > 5 * 60_000) void registration.update().catch(() => {});
        });
      }
    }
  });
} else if (!isNativeBuild) {
  // DEV: zabít existující service worker + vyčistit cache → PWA na ploše vždy svěží kód.
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then((regs) => {
      regs.forEach((r) => r.unregister());
    });
  }
  if ('caches' in window) {
    caches.keys().then((keys) => keys.forEach((k) => caches.delete(k)));
  }
}

const handleUpdate = () => {
  if (updateSWCallback) {
    updateSWCallback(true); // Reload page after update
  }
};

const handleDismiss = () => {
  showUpdateBanner = false;
  renderApp();
};

const renderApp = () => {
  perfMark('boot:render-app');
  const rootElement = document.getElementById('root');
  if (!rootElement) {
    throw new Error("Could not find root element to mount to");
  }

  // Nativní lištu drží iOS i přes přenačtení WebView: start vždy s viditelnou
  // lištou (graf ji pak schová sám), ať po reloadu s otevřeným grafem nezmizí.
  // Volá se před renderem, takže předbíhá skrytí z efektu grafu.
  void setNativeShellTabBarHidden(false);
  const root = ReactDOM.createRoot(rootElement);
  if (snapshotRenderParams) {
    root.render(
      <ErrorBoundary name="SnapshotRender">
        <React.Suspense fallback={null}>
          <SnapshotRenderPage params={snapshotRenderParams} />
        </React.Suspense>
      </ErrorBoundary>
    );
    return;
  }
  root.render(
    <React.StrictMode>
      <ErrorBoundary name="AppRoot">
        <UpdateBanner
          show={showUpdateBanner}
          onUpdate={handleUpdate}
          onDismiss={forceUpdate ? undefined : handleDismiss}
          forceUpdate={forceUpdate}
        />
        <App />
        <React.Suspense fallback={null}><DrawingMigrationPrompt /></React.Suspense>
        <NativePrivacyGate />
      </ErrorBoundary>
    </React.StrictMode>
  );
};

// Profil grafu (indikátory, styl, nastavení grafu) na server — pro automatické
// snímky a nová zařízení. Stránka snímku ho jen čte.
if (!snapshotRenderParams) {
  void import('./services/chartProfileSync').then(({ startChartProfileSync }) => startChartProfileSync());
  // Kresby v grafech deníku jako jedna vrstva podle trhu a času (chart_drawings).
  void import('./services/chartDrawingLayer').then(({ startChartDrawingLayer }) => startChartDrawingLayer());
}

// Initial render
renderApp();
