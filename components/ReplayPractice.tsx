import React from 'react';
import { practiceReport } from '../services/replayPractice';
type Report = ReturnType<ReturnType<typeof practiceReport>['summary']>;
const fmt = (n: number | undefined) =>
  n == null ? '—' : n.toLocaleString('cs-CZ', { maximumFractionDigits: 2 });
export function ReplayPractice({ report }: { report?: Report }) {
  if (!report) return <p role="status">Porovnávám dostupná rozhodnutí…</p>;
  const all = report.rows[0];
  if (!all?.n && !all?.skips) return <small>Pro srovnání zatím chybí vyhodnotitelné situace.</small>;
  const unknown = all.manual - all.wouldTp - all.wouldSl;
  return (
    <>
      <h3>Dodržení plánu a práce s pozicí</h3>
      <p>
        Plán před vstupem {all.plan}/{all.n} · Proti směru plánu {all.againstPlan} · Nesplněný close{' '}
        {all.missedClose}/{all.closeRules - all.unknownClose} · Neověřený close {all.unknownClose}
      </p>
      <p>
        Posun nebo zrušení SL u {all.changed} pozic · Dál od vstupu {all.widened} · Přitažení {all.tightened}{' '}
        · Odebrání {all.removed} · Změny bez vysvětlení {all.unexplainedMoves}
      </p>
      <p>
        Ruční výstupy bez změny velikosti {all.manual}. Při ponechání původního SL a TP by pak přišel nejdřív
        TP {all.wouldTp}× a SL {all.wouldSl}×. Nevyhodnoceno {unknown}×.
      </p>
      <small>
        Simulace od další minuty jen do odkrytého času, bez úprav SL a TP. Výsledek se nepřičítá do zisku.
      </small>
      <h3>Vstupy a vynechané situace</h3>
      <div className="vtable">
        <table>
          <thead>
            <tr>
              <th>Skupina</th>
              <th>Vstupy</th>
              <th>MFE / MAE v R</th>
              <th>Nevzal</th>
              <th>TP / SL</th>
              <th>Otevřené / nejisté</th>
            </tr>
          </thead>
          <tbody>
            {report.rows.map((r) => (
              <tr key={r.label}>
                <td>{r.label}</td>
                <td>{r.n}</td>
                <td>
                  {fmt(r.meanMfeR)} / {fmt(r.meanMaeR)} ({r.excursions})
                </td>
                <td>{r.skips}</td>
                <td>
                  {r.tp} / {r.sl}
                </td>
                <td>
                  {r.waiting} / {r.ambiguous}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <small>
        Průměrný pohyb ve prospěch a proti pozici v násobcích původního rizika. V závorce je počet
        jednoduchých pozic se známým rizikem. Skupiny se překrývají, řádky NY a Londýn porovnávají směr a
        seanci. Podrobnější řádky vyžadují shodný vzorec. Důvody vynechání vycházejí ze slov v zápisu.
        Výsledky TP a SL patří jen boxům „Nevzal“. Pokusy {report.count} · vyřazené případy {report.ignored} ·
        bez minutových dat {report.unavailable}.
      </small>
    </>
  );
}
