#!/bin/zsh
# Stálá obchodní služba Rithmicu (fáze 2 v3.1, rozhodnutí Filipa 29. 11.): po přihlášení k Macu běží sama, účet je
# připravený k obchodu a příkaz odejde jen kliknutím v appce. Nahrazuje službu jen pro čtení (ceny, upozornění,
# order flow i telefon dodává tahle). Žádný souhlas, věta ani Touch ID.
#
#   scripts/rithmic/install-rithmic-service.sh [--max-quantity N|rms] [--sl povinny|nepovinny] [--features a,b]
#   scripts/rithmic/install-rithmic-service.sh --uninstall
#
# - Spouští se JEN z kanonického checkoutu (~/alphatrade-worktrees/rithmic) s čistým stromem; zapíše konfiguraci
#   (účet z lucid.env, strop, povinný SL, funkce — neověřené výchozí vypnuté) a nainstalovaný commit. Služba pak
#   obchoduje jen s touto verzí (jiný commit / neuložené změny = nové vstupy stojí).
# - Strop výchozí 3 kusy (jako lucid.sh); „rms“ = jen limity propky, jen výslovně. SL výchozí povinný.
# - Nouzové zastavení: npx tsx scripts/rithmic/haltTrading.ts on (nebo tlačítko v appce); vypnout jen na Macu.
# - Aktualizace běžící služby: řízené předání (serviceHandoff.ts) — jen bez pozice; jinak nic nemění.
# Návrh: docs/reviews/rithmic-service-no-terminal-design-20261128.md („Fáze 2 v3.1“).
set -euo pipefail

LABEL=com.alphatrade.rithmic-service
READ_LABEL=com.alphatrade.rithmic-read
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DOMAIN="gui/$(id -u)"
die() { echo "CHYBA: $*" >&2; exit 1; }
ACCOUNT_HOME="$(dscl . -read "/Users/$(id -un)" NFSHomeDirectory 2>/dev/null | awk '{print $2}')"
[ -n "$ACCOUNT_HOME" ] || die "Nejde zjistit domov účtu."
CANONICAL="$ACCOUNT_HOME/alphatrade-worktrees/rithmic"
STATE="$ACCOUNT_HOME/Library/Application Support/AlphaTrade/rithmic"
LOGDIR="$ACCOUNT_HOME/Library/Application Support/AlphaTrade/rithmic-service"

if [ "${1:-}" = "--uninstall" ]; then
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  rm -f "$PLIST"
  echo "Stálá obchodní služba odinstalovaná. (Při otevřené pozici se konec zapsal jako rizikový — po dalším startu potvrď incident.)"
  exit 0
fi

MAXQ=3; SL=povinny; FEATURES=""
while [ $# -gt 0 ]; do
  case "$1" in
    --max-quantity) MAXQ="${2:-}"; shift 2 ;;
    --sl) SL="${2:-}"; shift 2 ;;
    --features) FEATURES="${2:-}"; shift 2 ;;
    *) die "Neznámá volba $1" ;;
  esac
done
[[ "$MAXQ" =~ '^([1-9][0-9]{0,2}|1000|rms)$' ]] || die "--max-quantity: číslo 1–1000 nebo rms."
[ "$SL" = povinny ] || [ "$SL" = nepovinny ] || die "--sl: povinny nebo nepovinny."
[[ "$FEATURES" =~ '^[a-zA-Z,]*$' ]] || die "--features: názvy oddělené čárkou."

# Jen z kanonického checkoutu, čistý strom, známý commit.
REPO="$(cd "${0:A:h}/../.." && pwd -P)"
[ ! -L "$CANONICAL" ] && [ "$REPO" = "$(cd "$CANONICAL" 2>/dev/null && pwd -P)" ] || die "Instalátor jde spustit jen z $CANONICAL (tady $REPO)."
[ -z "$(git -C "$REPO" status --porcelain --untracked-files=no)" ] || die "Checkout služby má neuložené změny — služba by s nimi neobchodovala."
COMMIT="$(git -C "$REPO" rev-parse HEAD)"
ENV_FILE="$REPO/scripts/rithmic/results/lucid.env"
[ -f "$ENV_FILE" ] || die "Chybí $ENV_FILE."
source "$ENV_FILE"
[ -n "${LUCID_USER:-}" ] && [ -n "${LUCID_ACCOUNT:-}" ] && [ -n "${TAILSCALE_LOGIN:-}" ] || die "V $ENV_FILE chybí LUCID_USER, LUCID_ACCOUNT nebo TAILSCALE_LOGIN."
LOADER="$REPO/node_modules/tsx/dist/loader.mjs"
[ -f "$LOADER" ] || die "Chybí $LOADER (npm ci v checkoutu služby)."
grep -q -- "--always-trading" "$REPO/scripts/rithmic/devTradeServer.ts" || die "Checkout služby neumí stálý obchod (--always-trading)."
security find-generic-password -s alphatrade-rithmic-prop -w >/dev/null 2>&1 || die "Heslo Rithmicu (alphatrade-rithmic-prop) není v Klíčence."
NODE="$(command -v node)"; [ -x "$NODE" ] || die "Nenašel jsem node."
for v in "$LUCID_USER" "$LUCID_ACCOUNT" "$TAILSCALE_LOGIN" "$REPO" "$NODE"; do
  [[ "$v" =~ '^[A-Za-z0-9@._/ +-]+$' ]] || die "Neočekávaný znak v hodnotě pro plist: $v"
done

# Běží něco jiného? lucid.sh nebo už běžící stálá služba → nic neměnit (předání přijde v části G).
{ pgrep -f "devTradeServer.ts.*--live-trading" || pgrep -f "devTradeServer.ts.*--close-only"; } >/dev/null && die "Běží lucid.sh (obchod/zavírání) — ukonči ho, až nebudeš v pozici."
# Běžící stálá služba: řízené předání (část G) — jen bez pozice a čekajících příkazů, s doloženým čistým koncem.
# Odmítnutí nebo nejasný výsledek = nic se nemění, stará služba běží dál.
if launchctl list "$LABEL" >/dev/null 2>&1 && [ -n "$(launchctl list "$LABEL" | sed -n 's/.*"PID" = \([0-9]*\);.*/\1/p')" ]; then
  "$NODE" --import "$LOADER" "$REPO/scripts/rithmic/serviceHandoff.ts" || die "Předání neprošlo — běžící služba zůstává (zkus to, až nebudeš v pozici)."
fi

mkdir -p "$STATE" "$LOGDIR" "$(dirname "$PLIST")"
KEY="$("$NODE" -e 'process.stdout.write(Buffer.from(JSON.stringify(["LucidTrading", process.argv[1]])).toString("base64url"))' "$LUCID_USER")"
# Konfigurace obchodu (trvanlivý zápis; služba ji ověří a při chybě nové vstupy zastaví).
"$NODE" -e '
const fs = require("fs"); const path = require("path");
const [file, user, account, maxq, sl, features, commit] = process.argv.slice(1);
const f = { pendingAdd: false, multiPairSwap: false, entrySplit: false, multiEntry: false, bareAdd: false };
for (const name of features.split(",").filter(Boolean)) { if (!(name in f)) { console.error("neznámá funkce " + name); process.exit(2); } f[name] = true; }
const config = { version: 1, system: "LucidTrading", user, account, maxQuantity: maxq === "rms" ? "rms" : Number(maxq), requireStop: sl !== "nepovinny", features: f, installedCommit: commit };
const tmp = file + ".tmp"; const fd = fs.openSync(tmp, "w", 0o600); fs.writeSync(fd, JSON.stringify(config)); fs.fsyncSync(fd); fs.closeSync(fd);
fs.renameSync(tmp, file); const dir = fs.openSync(path.dirname(file), "r"); fs.fsyncSync(dir); fs.closeSync(dir);
' "$STATE/trading-$KEY.json" "$LUCID_USER" "$LUCID_ACCOUNT" "$MAXQ" "$SL" "$FEATURES" "$COMMIT" || die "Konfiguraci nejde zapsat."

# Starý souhlas (model se souhlasem) se nepoužívá — přejmenovat, ať nikoho nemate.
CONSENT="$REPO/scripts/rithmic/results/live-trading-consent.json"
[ -f "$CONSENT" ] && mv "$CONSENT" "$CONSENT.ignored-$(date +%Y%m%d%H%M%S)"
# Služba čtení se nahrazuje (tahle dodává ceny, upozornění, order flow i telefon).
launchctl bootout "$DOMAIN/$READ_LABEL" 2>/dev/null || true
rm -f "$ACCOUNT_HOME/Library/LaunchAgents/$READ_LABEL.plist"
for _ in {1..30}; do launchctl list "$READ_LABEL" >/dev/null 2>&1 || break; sleep 1; done
# Ruční spuštění ruší blokace po odmítnutém přihlášení / opakovaných pádech.
rm -f "$STATE/service-manual-start-required" "$STATE/service-start-failures.json" "$STATE/read-manual-start-required"

cat > "$PLIST" <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array>
    <string>$NODE</string><string>--import</string><string>$LOADER</string>
    <string>scripts/rithmic/devTradeServer.ts</string>
    <string>--system</string><string>LucidTrading</string>
    <string>--user</string><string>$LUCID_USER</string>
    <string>--contract</string><string>MNQ</string>
    <string>--mobile</string>
    <string>--tailscale-login</string><string>$TAILSCALE_LOGIN</string>
    <string>--always-trading</string>
    <string>--order-flow</string>
  </array>
  <key>WorkingDirectory</key><string>$REPO</string>
  <key>EnvironmentVariables</key><dict>
    <key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
    <key>RITHMIC_DEV_ORIGINS</key><string>http://localhost:5273</string>
    <key>RITHMIC_SERVICE_JOB</key><string>1</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <!-- Znovu jen po chybě; blokace (odmítnuté přihlášení, zastavený adaptér, 3 pády v řadě) končí kódem 0. -->
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$LOGDIR/service.log</string>
  <key>StandardErrorPath</key><string>$LOGDIR/service.log</string>
  <key>ProcessType</key><string>Interactive</string>
</dict></plist>
PLIST_EOF

launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
launchctl bootstrap "$DOMAIN" "$PLIST"
# Doplňování archivu přeinstalovat z téhož checkoutu: nová verze stálou službu nezastavuje a historii při ní nestahuje.
if [ -x "$REPO/scripts/rithmic/install-orderflow-sync.sh" ]; then
  "$REPO/scripts/rithmic/install-orderflow-sync.sh" >/dev/null 2>&1 && echo "Doplňování archivu přeinstalováno." || echo "VAROVÁNÍ: doplňování archivu se nepřeinstalovalo — spusť scripts/rithmic/install-orderflow-sync.sh ručně."
fi
echo "Nainstalováno: $LABEL (commit ${COMMIT:0:8}, účet $LUCID_ACCOUNT, strop $MAXQ, SL $SL${FEATURES:+, funkce $FEATURES})."
echo "Log: $LOGDIR/service.log · nouzové zastavení: npx tsx scripts/rithmic/haltTrading.ts on"
echo "Spárovaná zařízení s plným rozsahem obchodují taky: npx tsx scripts/rithmic/pairDevice.ts --port 3311 --list"
