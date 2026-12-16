// QA stránka bez přihlášení: stránky backtest režimu (Session, Deník, Lab) se vzorovými daty.
// ?page=sessions|journal|lab  ?light  ?glass=1 (skleněný vzhled)  ?phone (úzké)
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import BacktestSessionsManager from '../../components/BacktestSessionsManager';
import BacktestSessionsView from '../../components/BacktestSessionsView';
import LabPage from '../../components/LabPage';
import AppBackground from '../../components/AppBackground';
import { setGlassMode, useGlassActive } from '../../components/at-glass/glassMode';
import { normalizeAppearance } from '../../lib/appearance';
import { accounts, trades } from './pagesData';
import '../../index.css';

const params = new URLSearchParams(location.search);
const theme = params.has('light') ? 'light' : 'dark';
setGlassMode(params.get('glass') === '1');

function Page() {
  const [page, setPage] = useState(params.get('page') ?? 'sessions');
  const glass = useGlassActive();
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('light-theme', theme === 'light');
    root.classList.toggle('aurora', true);
    root.classList.toggle('at-glass', glass);
  }, [glass]);
  return (
    <>
      <AppBackground settings={normalizeAppearance({ background: 'depths' })} dark={theme !== 'light'} />
      <main data-qa-glass={glass ? '1' : '0'} style={{ minHeight: '100vh', position: 'relative' }}>
        <nav style={{ position: 'fixed', top: 8, right: 8, zIndex: 9999, display: 'flex', gap: 6 }}>
          {['sessions', 'journal', 'lab'].map(p => <button key={p} onClick={() => setPage(p)} style={{ font: '11px system-ui', padding: '3px 8px', borderRadius: 6, background: p === page ? '#7c3aed' : '#1e293b', color: '#fff' }}>{p}</button>)}
        </nav>
        {page === 'sessions' && <div className="px-4 lg:px-8 pt-[80px] max-w-7xl mx-auto"><BacktestSessionsManager theme={theme} accounts={accounts} trades={trades} onUpdate={() => {}} onOpenRun={() => {}} /></div>}
        {page === 'journal' && <BacktestSessionsView theme={theme} accounts={accounts} trades={trades} />}
        {page === 'lab' && <div className="p-4 md:p-8 pt-[80px] max-w-7xl mx-auto w-full"><LabPage trades={trades} accounts={accounts} theme={theme} dashboardMode="backtesting" preps={[]} reviews={[]} experiments={[]} onUpdateExperiments={() => {}} /></div>}
      </main>
    </>
  );
}
createRoot(document.getElementById('root')!).render(<Page />);
