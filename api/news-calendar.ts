import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleNativeCors } from '../server/nativeCors.js';
import { loadNewsCalendar } from '../server/newsCalendar.js';

/**
 * Ekonomický kalendář (USD, tento týden) pro značky zpráv v LIVE grafu. Veřejná data, bez přihlášení.
 * Odpověď drží hodinu CDN, takže zdroj dostane nejvýš pár desítek dotazů denně a funkce se skoro nespouští.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (handleNativeCors(req, res, ['GET'])) return;
  if (req.method !== 'GET') return res.status(405).json({ error: 'method-not-allowed' });
  try {
    const events = await loadNewsCalendar();
    res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
    res.status(200).json({ events, fetchedAt: Date.now(), source: 'forexfactory' });
  } catch (error) {
    console.error('[news-calendar] Zdroj nedostupný:', error);
    // Appka si drží poslední známý týden u sebe; krátká cache, ať se zdroj brzy zkusí znovu.
    res.setHeader('Cache-Control', 's-maxage=120');
    res.status(502).json({ error: 'calendar-unavailable' });
  }
}
