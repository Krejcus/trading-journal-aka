import { useEffect, useState } from 'react';

const dayKey = () => new Date().toDateString();

/**
 * Lokální den, který se sám obnoví po půlnoci (kontrola každou minutu a při návratu na kartu).
 * Widgety s „dnes“ / „tento měsíc“ ho dají do závislostí useMemo, jinak by otevřený tab
 * přes noc ukazoval včerejšek.
 */
export function useDayTick(): string {
  const [day, setDay] = useState(dayKey);
  useEffect(() => {
    const check = () => setDay(prev => (prev === dayKey() ? prev : dayKey()));
    const id = window.setInterval(check, 60_000);
    document.addEventListener('visibilitychange', check);
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', check); };
  }, []);
  return day;
}
