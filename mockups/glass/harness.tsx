import '../../index.css';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { GlassUiProvider, useGlassUi } from '../../lib/glassUi';
import { GlassUnderlay } from '../../components/liquid-glass/GlassUnderlay';
import AppBackground from '../../components/AppBackground';
import { DEFAULT_APPEARANCE } from '../../lib/appearance';

const level = new URLSearchParams(location.search).get('glass') ?? 'all';
localStorage.setItem('alphatrade.glassUi', level);
if (new URLSearchParams(location.search).get('theme') === 'light') document.documentElement.classList.add('light-theme');

function Page() {
  const { controls, cards } = useGlassUi();
  const dark = !document.documentElement.classList.contains('light-theme');
  return <>
    <AppBackground settings={DEFAULT_APPEARANCE} dark={dark} />
    <div className="h-screen flex overflow-hidden bg-[var(--bg-page)] text-[var(--text-primary)] p-3 gap-3">
      <div className="w-[220px] shrink-0">
        <div className="sidebar-glass floating-glass-header rounded-lg flex flex-col h-full overflow-hidden relative p-4 gap-3">
          {controls && <GlassUnderlay />}
          {['Dashboard','Historie','Deník','Kalendář','LIVE','Nastavení'].map(x => <div key={x} className="relative z-10 text-sm">{x}</div>)}
        </div>
      </div>
      <div className="flex-1 grid grid-cols-3 gap-3 content-start">
        {['P&L dnes','Win rate','Equity','Průměrný R','Obchody','Drawdown'].map(t => (
          <div key={t} className="dashboard-widget-shell" style={{ minHeight: 160 }}>
            {cards && <GlassUnderlay />}
            <div className="widget-card rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4 h-full"><div className="text-xs opacity-60">{t}</div><div className="text-2xl font-bold">+1 240 $</div></div>
          </div>
        ))}
      </div>
    </div>
  </>;
}
createRoot(document.getElementById('root')!).render(<GlassUiProvider><Page /></GlassUiProvider>);
