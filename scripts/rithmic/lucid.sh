#!/bin/zsh
# Služba pro účet Lucid jedním příkazem. Spouští JEN člověk v terminálu (obchodní režim chce opsání věty).
#
#   scripts/rithmic/lucid.sh             obchodní režim: vydá souhlas a spustí službu (PC 3311, telefon 3313)
#   scripts/rithmic/lucid.sh obnovit     existující souhlas, potvrzení heslem k Macu nebo přes Touch ID
#   scripts/rithmic/lucid.sh cteni       jen čtení (graf a stav účtu, žádné příkazy)
#   scripts/rithmic/lucid.sh zavirani    jen zavírání a správa SL/TP (když souhlas vypršel a pozice zůstala)
#
# Proměnné: KS = strop kontraktů v souhlasu (výchozí 3, vždy nejvýše podle RMS účtu), HODIN = platnost (výchozí 12),
# SL=povinny = každý vstup musí mít SL (pak nejde ani přikoupení bez SL/TP). Bez ní souhlas povolí vstup
# a přikoupení BEZ SL/TP (--allow-no-stop) — vydání souhlasu to vypíše před větou („SL u vstupu: NEPOVINNÝ").
# Účet, uživatel a přihlášení Tailscale jsou v scripts/rithmic/results/lucid.env (mimo git).
# Rithmic Test běží zvlášť (porty 3321/3323) a tahle služba ho neovlivní.
# Znovu spustit při běžící službě nejde (zámek); nový souhlas by běžící službě zastavil nové vstupy (chce restart).
set -e
set -o pipefail
cd "${0:A:h}/../.."
# Skutečný účet jen z jednoho checkoutu (tam leží stav ochrany a souhlas); služba to ověřuje i sama.
# Domov ze systémového účtu, ne z $HOME (přepis proměnné by z jiného checkoutu udělal „kanonický“); služba to ověří znovu.
ACCOUNT_HOME="$(dscl . -read "/Users/$(id -un)" NFSHomeDirectory 2>/dev/null | awk '{print $2}')"
CANONICAL="${ACCOUNT_HOME:-/nonexistent}/alphatrade-worktrees/rithmic"
[ ! -L "$CANONICAL" ] && [ "$(pwd -P)" = "$(cd "$CANONICAL" 2>/dev/null && pwd -P)" ] || { echo "lucid.sh jde spustit jen z $CANONICAL (tam je stav ochrany a souhlas), ne z $(pwd -P). Pozici jde zavřít v platformě brokera (R|Trader / Lucid)." >&2; exit 2; }

# Stálá obchodní služba (launchd, fáze 2 v3.1) drží účet: lucid.sh na skutečném účtu nespouštět (soupeřily by o zámek
# a model se souhlasem by šel vedle stálého obchodu). Nouzové zastavení: npx tsx scripts/rithmic/haltTrading.ts on.
# Výjimka: `zavirani`, když stálá služba prokazatelně NEBĚŽÍ (blokace po pádu / odmítnutém přihlášení) — nouzová
# cesta k zavření z appky. Výlučnost dál drží kernelový zámek účtu (běžící služba = lucid.sh se nespustí).
if [ -f "$ACCOUNT_HOME/Library/LaunchAgents/com.alphatrade.rithmic-service.plist" ]; then
  SERVICE_PID="$(launchctl list com.alphatrade.rithmic-service 2>/dev/null | sed -n 's/.*"PID" = \([0-9]*\);.*/\1/p' || true)"
  if [ "${1:-}" != "zavirani" ] || [ -n "$SERVICE_PID" ]; then
    echo "Stálá obchodní služba (launchd) je nainstalovaná${SERVICE_PID:+ a běží (PID $SERVICE_PID)} — lucid.sh na skutečném účtu nespouštím. Zastavit obchod: npx tsx scripts/rithmic/haltTrading.ts on · když služba stojí, jde jen: scripts/rithmic/lucid.sh zavirani · odinstalovat: scripts/rithmic/install-rithmic-service.sh --uninstall" >&2
    exit 2
  fi
  echo "Stálá služba neběží — spouštím jen zavírání a správu SL/TP (zámek účtu hlídá, že nepoběží obě)."
fi
ENV_FILE="scripts/rithmic/results/lucid.env"
[ -f "$ENV_FILE" ] || { echo "Chybí $ENV_FILE (LUCID_USER, LUCID_ACCOUNT, TAILSCALE_LOGIN)." >&2; exit 2; }
source "$ENV_FILE"
[ -n "$LUCID_USER" ] && [ -n "$LUCID_ACCOUNT" ] && [ -n "$TAILSCALE_LOGIN" ] || { echo "V $ENV_FILE chybí LUCID_USER, LUCID_ACCOUNT nebo TAILSCALE_LOGIN." >&2; exit 2; }
SYSTEM="LucidTrading"
MODE="${1:-obchod}"
COMMON=(--system "$SYSTEM" --user "$LUCID_USER" --contract MNQ --mobile --tailscale-login "$TAILSCALE_LOGIN")
NO_STOP=(--allow-no-stop)
[ "${SL:-}" = "povinny" ] && NO_STOP=()
# VICE_VSTUPU=ano zapne víc čekajících vstupů a vstupy s libovolnými SL/TP (proti brokerovi zatím neověřeno);
# bez toho platí jeden čekající vstup jako dřív. Jen pro obchodní režim (obchod / obnovit).
MULTI=()
[ "${VICE_VSTUPU:-}" = "ano" ] && MULTI=(--multi-entry)
# ORDER_FLOW=ano zapne order flow pro indikátory Bubliny a Volume profil (odběr NQ, objem po cenách, velké
# obchody). Jen zobrazení — do příkazů, upozornění ani svíček nezasahuje; platí ve všech režimech.
FLOW=()
[ "${ORDER_FLOW:-}" = "ano" ] && FLOW=(--order-flow)
# Kopírka (29. 11. 2026): LUCID_FOLLOWERS="ÚČET2,ÚČET3" v lucid.env = followeři na stejném přihlášení; souhlas
# pak pokryje všechny účty (verze 3, věta se všemi) a služba spustí kopírku VYPNUTOU (zapíná se v appce).
FOLLOW=()
[ -n "${LUCID_FOLLOWERS:-}" ] && FOLLOW=(--followers "$LUCID_FOLLOWERS")
export RITHMIC_DEV_ORIGINS="http://localhost:5273"

if [ ! -t 0 ] || [ ! -t 1 ]; then
  echo "Spusť to v terminálu (obchodní režim se potvrzuje opsáním věty)." >&2
  exit 2
fi

# Služba „jen čtení“ jako launchd úloha (install-rithmic-read.sh) drží přihlášení k Rithmicu: uvolnit ji
# (odpojit úlohu, ať ji KeepAlive hned nespustí znovu) a po skončení vrátit — jen když značka pořád patří
# tomuhle běhu (při `obnovit` ji převezme nový běh a starý pak čtení nevrací).
READ_LABEL=com.alphatrade.rithmic-read
READ_PLIST="$HOME/Library/LaunchAgents/$READ_LABEL.plist"
READ_MARK="$HOME/Library/Application Support/AlphaTrade/rithmic/read-paused-by-lucid"
DOMAIN="gui/$(id -u)"
if [ -f "$READ_PLIST" ]; then
  mkdir -p "${READ_MARK:h}"
  print -r -- "$$" > "$READ_MARK"
  if launchctl list "$READ_LABEL" >/dev/null 2>&1; then
    echo "Uvolňuji službu jen pro čtení (launchd)…"
    launchctl bootout "$DOMAIN/$READ_LABEL" 2>/dev/null || true
    for _ in {1..30}; do launchctl list "$READ_LABEL" >/dev/null 2>&1 || break; sleep 1; done
  fi
  restore_read() {
    if [ "$(cat "$READ_MARK" 2>/dev/null)" = "$$" ]; then
      rm -f "$READ_MARK"
      launchctl bootout "$DOMAIN/$READ_LABEL" 2>/dev/null || true
      launchctl bootstrap "$DOMAIN" "$READ_PLIST" 2>/dev/null && echo "Služba jen pro čtení zase běží (launchd)."
    fi
  }
  trap restore_read EXIT
  # Ctrl+C: shell počká, až služba doběhne, a teprve pak skončí (a vrátí čtení).
  trap 'exit 130' INT TERM
fi

case "$MODE" in
  obchod)
    npx tsx scripts/rithmic/grantLiveTrading.ts --system "$SYSTEM" --user "$LUCID_USER" --account "$LUCID_ACCOUNT" \
      --hours "${HODIN:-12}" --max-quantity "${KS:-3}" "${NO_STOP[@]}" "${FOLLOW[@]}"
    npx tsx scripts/rithmic/devTradeServer.ts "${COMMON[@]}" --live-trading "${MULTI[@]}" "${FLOW[@]}"
    ;;
  obnovit)
    ./node_modules/.bin/tsx scripts/rithmic/devTradeServer.ts "${COMMON[@]}" --live-trading --resume-touch-id --resume-account "$LUCID_ACCOUNT" "${MULTI[@]}" "${FLOW[@]}"
    ;;
  cteni)
    npx tsx scripts/rithmic/devTradeServer.ts "${COMMON[@]}" --read-only "${FLOW[@]}"
    ;;
  zavirani)
    npx tsx scripts/rithmic/devTradeServer.ts "${COMMON[@]}" --close-only "${FLOW[@]}"
    ;;
  *)
    echo "Neznámý režim: $MODE (obchod | obnovit | cteni | zavirani)" >&2
    exit 2
    ;;
esac
