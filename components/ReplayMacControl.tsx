import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, FolderInput, Laptop, Link2, Unlink, FileUp, Loader2, Check } from 'lucide-react';
import { canLink, hasMac, forgetMac, macEvent } from '../services/replayMac';
import { useMacResume } from '../hooks/useMacResume';
import { linkReplay, replayProfile } from '../services/replayProfile';
import { importReplayCopy } from '../services/replayTransfer';
import { verifyAstraDrawings } from '../services/replayDrawingCheck';

export function ReplayMacControl({ refresh }: { refresh: () => Promise<void> }) {
  const [owner, identify] = useState('');
  const [expanded, show] = useState(false);
  const [linked, mark] = useState(false);
  const [busy, work] = useState('');
  const [note, tell] = useState('');
  const abort = useRef<AbortController | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let live = true;
    const check = () =>
      void replayProfile()
        .then((profile) => {
          if (!live) return;
          identify(profile?.owner ?? '');
          mark(hasMac(profile?.owner ?? null));
        })
        .catch(() => {
          if (live) {
            identify('');
            mark(false);
          }
        });
    check();
    window.addEventListener(macEvent, check);
    window.addEventListener('focus', check);
    return () => {
      live = false;
      abort.current?.abort();
      window.removeEventListener(macEvent, check);
      window.removeEventListener('focus', check);
    };
  }, []);
  useMacResume(owner || null);
  if (!owner) return null;
  async function action(kind: 'mentor' | 'archive' | 'file' | 'check', file?: File) {
    if (busy) return;
    const c = new AbortController();
    abort.current = c;
    work(kind);
    tell('');
    try {
      if (kind === 'mentor') {
        if (linked) {
          forgetMac(owner);
          tell('Astra je odpojená a sama se už nepřipojí.');
          return;
        }
        await linkReplay('mentor', c.signal, owner);
        if (!c.signal.aborted) tell('Připojeno.');
      } else if (kind === 'check') {
        const { model, marks } = await verifyAstraDrawings(owner, c.signal);
        tell(
          'Kreslení přes ' +
            model +
            ' ověřeno. Vybrané značky · ' +
            marks.map((m) => m.mark.title).join(', ') +
            '.',
        );
      } else {
        if (file && file.size > 180 * 1024 * 1024)
          throw Error('Soubor je příliš velký. Zkus přenos přímo z Macu.');
        const archive = file
          ? JSON.parse(await file.text())
          : (await linkReplay('archive', c.signal, owner)).archive;
        if (c.signal.aborted || (await replayProfile())?.owner !== owner) return;
        const result = await importReplayCopy(owner, archive);
        if (c.signal.aborted) return;
        await refresh();
        tell(
          'Replaye v záloze · ' +
            result.total +
            '   Přidáno · ' +
            result.added +
            '   Playbooky · ' +
            result.books +
            '. Kopie najdeš v seznamu pod označením „Z Macu“.',
        );
      }
    } catch (error) {
      if (!c.signal.aborted)
        tell(
          error instanceof SyntaxError
            ? 'Vyber zálohu Replay-v27-pro-v28.json.'
            : error instanceof Error
              ? error.message
              : 'Připojení se nezdařilo.',
        );
    } finally {
      if (abort.current === c) work('');
    }
  }
  const button =
    'inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 py-2 text-xs font-semibold hover:bg-violet-500/10 focus-visible:outline-2 focus-visible:outline-violet-400 disabled:opacity-50';
  return (
    <div className="mb-5 text-[var(--text-primary)]">
      <button
        className="inline-flex items-center gap-2 text-[13px] font-semibold rounded-md hover:text-violet-500 focus-visible:outline-violet-400"
        onClick={() => show(!expanded)}
        aria-expanded={expanded}
        aria-controls="replay-mac-options"
      >
        <Laptop size={16} />
        Astra na Macu{' '}
        {linked && (
          <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
            <Check size={14} />
            Připojeno
          </span>
        )}
        <ChevronDown size={14} className={expanded ? 'rotate-180' : ''} />
      </button>
      <div id="replay-mac-options" hidden={!expanded}>
        <p className="my-2 max-w-[74ch] text-xs leading-relaxed text-[var(--text-secondary)]">
          {canLink()
            ? 'Připojení stačí povolit jednou v okně Astry na Macu, potom se obnovuje samo. Pro přenos uložených replayů a Playbooku použij stejný prohlížeč jako dřív.'
            : 'Na webu AlphaTrade můžeš připojit místní Astru. Zde můžeš načíst soukromou zálohu v28.'}{' '}
          Kopie z Macu zůstanou v tomto prohlížeči. Přenos zachová původní data i zdejší úpravy.
        </p>
        <div className="flex flex-wrap gap-2">
          {canLink() && (
            <button className={button} disabled={!!busy} onClick={() => action('mentor')}>
              {linked ? <Unlink size={14} /> : <Link2 size={14} />}
              {linked ? 'Odpojit Astru' : 'Připojit Astru'}
            </button>
          )}
          {linked && (
            <button className={button} disabled={!!busy} onClick={() => action('check')}>
              Ověřit kreslení · 1 dotaz
            </button>
          )}
          {canLink() && (
            <button className={button} disabled={!!busy} onClick={() => action('archive')}>
              <FolderInput size={14} />
              Přenést replaye a paměť
            </button>
          )}
          <button className={button} disabled={!!busy} onClick={() => picker.current?.click()}>
            <FileUp size={14} />
            Načíst soubor v28
          </button>
          <input
            ref={picker}
            type="file"
            accept=".json"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void action('file', file);
            }}
          />
        </div>
        {(busy || note) && (
          <div className="mt-2 flex items-center gap-2 text-xs leading-relaxed" role="status">
            {busy ? (
              <>
                <Loader2 size={14} className="motion-safe:animate-spin" />
                {busy === 'file'
                  ? 'Načítám místní kopii…'
                  : busy === 'check'
                    ? 'Zkouším výběr na fiktivním obchodu…'
                    : 'Potvrď akci v okně Astry na Macu.'}
                <button
                  onClick={() => {
                    abort.current?.abort();
                    work('');
                  }}
                  className="underline"
                >
                  Zrušit
                </button>
              </>
            ) : (
              note
            )}
          </div>
        )}
      </div>
    </div>
  );
}
