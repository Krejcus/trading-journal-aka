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

# Volby se mění jen výslovně: bez nich platí ověřená předchozí konfigurace (první instalace: strop 3, SL povinný,
# neověřené funkce vypnuté). --features none = všechny vypnout.
# Followeři kopírky (1. 12. 2026): LUCID_FOLLOWERS="ÚČET2,ÚČET3" v lucid.env (stejné přihlášení); chybí = bez kopírky.
# Instalátor je zapíše do konfigurace; změna followerů = změna rizika (potvrzení) a jde jen při klidné kopírce.
# Všechny účty přihlášení (1. 12. 2026, §26): LUCID_ACCOUNTS=all v lucid.env (bez LUCID_FOLLOWERS) — obchodovat jde
# každý účet, který přihlášení vidí, i nově koupený (objeví se po dalším přihlášení služby nebo po „Načíst účty“).
MAXQ=""; SL=""; FEATURES=""; RISK_APPROVED=""
while [ $# -gt 0 ]; do
  case "$1" in
    --max-quantity) MAXQ="${2:-}"; shift 2 ;;
    --sl) SL="${2:-}"; shift 2 ;;
    --features) FEATURES="${2:-}"; shift 2 ;;
    --risk-approved) RISK_APPROVED="${2:-}"; shift 2 ;;
    *) die "Neznámá volba $1" ;;
  esac
done
# Instalace nastavuje riziko a schvaluje kód, se kterým se obchoduje → spouští ji člověk v terminálu (critic 29. 11., P2-5).
# Bez terminálu (rozhodnutí Filipa 5. 12. 2026: potvrzuje v projektovém chatu, terminál neotvírá): aktualizace BEZ změny
# rizika projde sama; změna rizika jen s `--risk-approved KÓD`, kde KÓD je otisk přesně té cílové konfigurace, kterou
# instalátor předtím vypsal a Filip schválil. Jiná změna = jiný otisk = nic se neděje.
INTERACTIVE=0
{ [ -t 0 ] && [ -t 1 ]; } && INTERACTIVE=1

# Jen z kanonického checkoutu, čistý strom (stejné pravidlo jako služba: i nesledované soubory), známý commit.
REPO="$(cd "${0:A:h}/../.." && pwd -P)"
[ ! -L "$CANONICAL" ] && [ "$REPO" = "$(cd "$CANONICAL" 2>/dev/null && pwd -P)" ] || die "Instalátor jde spustit jen z $CANONICAL (tady $REPO)."
[ -z "$(git -C "$REPO" --no-optional-locks status --porcelain --untracked-files=normal)" ] || die "Checkout služby má neuložené nebo nesledované soubory — služba by s nimi neobchodovala."
COMMIT="$(git -C "$REPO" rev-parse HEAD)"
ENV_FILE="$REPO/scripts/rithmic/results/lucid.env"
[ -f "$ENV_FILE" ] || die "Chybí $ENV_FILE."
# Stejná přísná čtečka jako služba a terminál: cokoli, kde by se `source` a čtečka mohly rozejít, = konec.
[ -f "$REPO/node_modules/tsx/dist/loader.mjs" ] || die "Chybí tsx (npm ci v checkoutu služby)."
"$(command -v node)" --import "$REPO/node_modules/tsx/dist/loader.mjs" "$REPO/scripts/rithmic/serviceInstall.ts" env-check --file "$ENV_FILE" || die "lucid.env nejde použít (viz výše)."
source "$ENV_FILE"
[ -n "${LUCID_USER:-}" ] && [ -n "${LUCID_ACCOUNT:-}" ] && [ -n "${TAILSCALE_LOGIN:-}" ] || die "V $ENV_FILE chybí LUCID_USER, LUCID_ACCOUNT nebo TAILSCALE_LOGIN."
LOADER="$REPO/node_modules/tsx/dist/loader.mjs"
[ -f "$LOADER" ] || die "Chybí $LOADER (npm ci v checkoutu služby)."
grep -q -- "--always-trading" "$REPO/scripts/rithmic/devTradeServer.ts" || die "Checkout služby neumí stálý obchod (--always-trading)."
security find-generic-password -s alphatrade-rithmic-prop -w >/dev/null 2>&1 || die "Heslo Rithmicu (alphatrade-rithmic-prop) není v Klíčence."
NODE="$(command -v node)"; [ -x "$NODE" ] || die "Nenašel jsem node."
# Brána Rithmicu (8. 12. 2026): výchozí Frankfurt; na US open přeposílání z Chicaga zaostávalo o 13–37 s
# → LUCID_GATEWAY=rprotocol.rithmic.com v lucid.env přepne na Chicago (napřímo). Jen známé brány Rithmicu.
GATEWAY="${LUCID_GATEWAY:-rprotocol-de.rithmic.com}"
[[ "$GATEWAY" =~ '^rprotocol(-[a-z0-9]+)?\.rithmic\.com$' ]] || die "Neznámá brána Rithmicu: $GATEWAY"
echo "Brána Rithmicu: $GATEWAY"
for v in "$LUCID_USER" "$LUCID_ACCOUNT" "$TAILSCALE_LOGIN" "$REPO" "$NODE" "$GATEWAY"; do
  [[ "$v" =~ '^[A-Za-z0-9@._/ +-]+$' ]] || die "Neočekávaný znak v hodnotě pro plist: $v"
done
HELPER=("$NODE" --import "$LOADER" "$REPO/scripts/rithmic/serviceInstall.ts")
# Stav launchd úlohy BEZ subshellu (die funguje): JQ_STATE = absent | loaded, JQ_PID = PID nebo prázdné.
# Chyba dotazu (cokoli kromě „Could not find service“) = konec, nikdy „úloha neběží“ (Codex 29. 11., 6. kolo, P1-1).
job_query() {
  local out rc=0
  out="$(launchctl print "$DOMAIN/$1" 2>&1)" || rc=$?
  JQ_PID=""
  if [ "$rc" = 0 ]; then
    JQ_STATE=loaded
    JQ_PID="$(print -r -- "$out" | sed -n 's/^[[:space:]]*pid = \([0-9][0-9]*\)$/\1/p' | head -1 || true)"
    # Bez PID jen při VÝSLOVNĚ rozpoznaném neběžícím stavu; cokoli jiného (jiný formát výstupu) = konec (Codex 8. kolo).
    # „spawn scheduled“ (6. 12. 2026) = úloha skončila chybou a launchd ji za chvíli spustí znovu (KeepAlive) — teď
    # neběží žádný proces. Kdyby launchd mezitím spustil nový, rozhoduje dál zámek účtu (krok 5): drží-li ho, jde se
    # přes předání, jinak se úloha jen odpojí. Dřív to instalátor odmítl a zaseklou úlohu musel někdo odpojit ručně.
    if [ -z "$JQ_PID" ] && ! print -r -- "$out" | grep -qE '^[[:space:]]*state = (not running|spawn scheduled)$'; then die "launchd: stav úlohy $1 nejde jednoznačně určit (PID ani „not running“ / „spawn scheduled“) — nic neměním."; fi
    # Spadlá úloha jiné instance (jiný LUCID_USER) mohla spadnout s pozicí — tu neodpojovat (critic 6. 12.). `--user` z argumentů
    # úlohy musí být uživatel této instalace; nejde-li to ověřit = konec.
    if [ -z "$JQ_PID" ] && [ "$1" = "$LABEL" ] && print -r -- "$out" | grep -qE '^[[:space:]]*state = spawn scheduled$'; then
      local job_user
      job_user="$(print -r -- "$out" | awk '{ gsub(/^[ \t]+|[ \t]+$/, "") } prev == "--user" { print; exit } { prev = $0 }')"
      [ -n "$job_user" ] && [ "$job_user" = "$LUCID_USER" ] || die "launchd: úloha $1 čeká na nové spuštění, ale patří jinému uživateli (${job_user:-neověřeno}) — nic neměním."
    fi
    return 0
  fi
  if [ "$rc" = 113 ] || print -r -- "$out" | grep -q "Could not find service"; then JQ_STATE=absent; return 0; fi
  die "Stav launchd úlohy $1 nejde zjistit (kód $rc) — nic neměním."
}

mkdir -p "$STATE" "$LOGDIR" "$(dirname "$PLIST")"
KEY="$("$NODE" -e 'process.stdout.write(Buffer.from(JSON.stringify(["LucidTrading", process.argv[1]])).toString("base64url"))' "$LUCID_USER")"
HOLD="$STATE/service-manual-start-required"
SYNC_LABEL=com.alphatrade.orderflow-sync
SYNC_PLIST="$ACCOUNT_HOME/Library/LaunchAgents/$SYNC_LABEL.plist"
READ_PLIST="$ACCOUNT_HOME/Library/LaunchAgents/$READ_LABEL.plist"

# Jedna instalace najednou (Codex 29. 11., 3. kolo, P1-7).
INSTALL_LOCK="$STATE/install-rithmic-service.lock.d"
BOOT="$(sysctl -n kern.bootsessionuuid 2>/dev/null || echo neznamy)"
if ! mkdir "$INSTALL_LOCK" 2>/dev/null; then
  # Zbytek po instalaci přerušené výpadkem (jiný boot Macu nebo mrtvý PID) se převezme; živá instalace ne.
  OWNER="$(cat "$INSTALL_LOCK/owner" 2>/dev/null || true)"; OWNER_PID="${OWNER%% *}"; OWNER_BOOT="${OWNER#* }"
  if [ -n "$OWNER_PID" ] && [ "$OWNER_BOOT" = "$BOOT" ] && kill -0 "$OWNER_PID" 2>/dev/null; then die "Jiná instalace služby právě běží (PID $OWNER_PID)."; fi
  [ -n "$OWNER" ] || die "Složka zámku instalace $INSTALL_LOCK nemá vlastníka — ověř, že žádná instalace neběží, a smaž ji."
  echo "Převzímám zámek instalace po neběžící instalaci ($OWNER)."
fi
print -r -- "$$ $BOOT" > "$INSTALL_LOCK/owner"
# Blokace služby při startu instalace (PŘED plánem a čekáním na „ano“): na konci se smaže jen tahle; vznikne-li
# během instalace nová, instalace skončí (Codex 29. 11., 6. kolo).
HOLD_AT_START="$(cat "$HOLD" 2>/dev/null || true)"
MARK="$STATE/service-install-in-progress"
SYNC_PARKED="$STATE/orderflow-sync.plist.parked-by-installer"
MARK_OURS=0; DONE=0; SYNC_STOPPED=0; READ_STOPPED=0; SERVICE_BOOTED_OUT=0
cleanup() {
  # Vlastní značka instalace pryč vždy (blokaci služby `service-manual-start-required` neúspěch NEMĚNÍ — mohla vzniknout
  # během instalace). Při neúspěchu vrátit odstavené čtení, doplňování archivu a starou službu.
  [ "$MARK_OURS" != 1 ] || rm -f "$MARK"
  if [ "$DONE" != 1 ]; then
    [ "${SYNC_PARKED_OURS:-0}" != 1 ] || [ ! -f "$SYNC_PARKED" ] || [ -f "$SYNC_PLIST" ] || mv "$SYNC_PARKED" "$SYNC_PLIST" 2>/dev/null || true
    # Starou službu jsme odpojili a instalace selhala: radši ji vrátit (s incidentem je bezpečnější než žádná).
    if [ "$SERVICE_BOOTED_OUT" = 1 ]; then
      if [ -f "$PLIST" ] && launchctl bootstrap "$DOMAIN" "$PLIST" 2>/dev/null; then echo "Stará služba vrácena do launchd — zkontroluj log, jestli naběhla." >&2
      else echo "POZOR: stálá služba byla odpojena a NEPODAŘILO se ji vrátit — služba NEBĚŽÍ. Pozici zavři v R|Trader nebo lucid.sh zavirani." >&2; fi
    fi
    [ "$READ_STOPPED" != 1 ] || [ ! -f "$READ_PLIST" ] || launchctl bootstrap "$DOMAIN" "$READ_PLIST" 2>/dev/null || true
    [ "$SYNC_STOPPED" != 1 ] || [ ! -f "$SYNC_PLIST" ] || launchctl bootstrap "$DOMAIN" "$SYNC_PLIST" 2>/dev/null || true
  fi
  rm -f "$INSTALL_LOCK/owner"; rmdir "$INSTALL_LOCK" 2>/dev/null || true
}
trap cleanup EXIT

# 1) Cílová konfigurace a její ověření PŘED čímkoli, co se dotkne běžící služby.
NEXT="$STATE/trading-$KEY.json.next"
PLAN_RC=0
"${HELPER[@]}" plan --key "$KEY" --user "$LUCID_USER" --account "$LUCID_ACCOUNT" --commit "$COMMIT" \
  --max-quantity "$MAXQ" --sl "$SL" --features "$FEATURES" --followers "${LUCID_FOLLOWERS:-none}" --accounts "${LUCID_ACCOUNTS:-installed}" --out "$NEXT" || PLAN_RC=$?
[ "$PLAN_RC" = 0 ] || [ "$PLAN_RC" = 10 ] || die "Konfigurace neprošla — služba zůstává beze změny."
if [ "$PLAN_RC" = 10 ]; then
  if [ "$INTERACTIVE" = 1 ] && [ -z "$RISK_APPROVED" ]; then
    read -r "ANS?Mění se riziko skutečného účtu (viz změny výše). Napiš ano pro pokračování: "
    [ "$ANS" = ano ] || die "Nepotvrzeno — služba zůstává beze změny."
  else
    RISK_CODE="$(shasum -a 256 "$NEXT" | cut -c1-12)"
    if [ "$RISK_APPROVED" != "$RISK_CODE" ]; then
      echo "RISK-CODE: $RISK_CODE"
      die "Mění se riziko skutečného účtu (viz změny výše) — potřeba schválení této změny (--risk-approved $RISK_CODE). Služba zůstává beze změny."
    fi
    echo "Změna rizika schválená kódem $RISK_CODE."
  fi
fi

# 2) Běží lucid.sh (obchod / zavírání / čtení ručně)? Nic neměnit.
{ pgrep -f "devTradeServer.ts.*--live-trading" || pgrep -f "devTradeServer.ts.*--close-only"; } >/dev/null && die "Běží lucid.sh (obchod/zavírání) — ukonči ho, až nebudeš v pozici."

# 3) Značka „probíhá instalace“ (vlastní soubor, ne blokace služby): restartující se úloha se nepřihlásí — služba ji čte
#    hned po zámku, před přihlášením.
# Atomicky (dočasný soubor + přejmenování): prázdná značka po výpadku proudu by jinak blokovala navždy.
{ print -r -- "$(date -u +%Y-%m-%dT%H:%M:%SZ) probíhá instalace (install-rithmic-service.sh, PID $$, boot $BOOT)" > "$MARK.tmp" && mv "$MARK.tmp" "$MARK"; } || die "Značku instalace nejde zapsat — nic neměním."
MARK_OURS=1

# 4) Čtení a doplňování archivu (jen čtou) odstavit hned: držely by zámek účtu a v mezeře by ho mohly vzít.
#    Při neúspěchu instalace se vrátí (cleanup). Plist čtení se maže až po úspěchu.
job_query "$SYNC_LABEL"
if [ "$JQ_STATE" = loaded ]; then
  launchctl bootout "$DOMAIN/$SYNC_LABEL" 2>/dev/null || true; SYNC_STOPPED=1
  for _ in {1..30}; do job_query "$SYNC_LABEL"; [ "$JQ_STATE" = absent ] && break; sleep 1; done
  [ "$JQ_STATE" = absent ] || die "Doplňování archivu se nepodařilo odpojit — nic neměním."
fi
# Starý plist archivu odložit: po přihlášení k Macu by jinak RunAtLoad pustil starou verzi (Codex 29. 11., 4. kolo, P2).
SYNC_PARKED_OURS=0
[ ! -f "$SYNC_PLIST" ] || { mv "$SYNC_PLIST" "$SYNC_PARKED" && SYNC_PARKED_OURS=1; }
launchctl list "$READ_LABEL" >/dev/null 2>&1 && { launchctl bootout "$DOMAIN/$READ_LABEL" 2>/dev/null || true; READ_STOPPED=1; }
for _ in {1..30}; do launchctl list "$READ_LABEL" >/dev/null 2>&1 || break; sleep 1; done
for _ in {1..30}; do pgrep -f "orderFlowBackfill|orderflow-sync" >/dev/null || break; sleep 1; done

# 5) Kdo drží účet? Zámek volný = nic neběží a díky značce ani nenaběhne. Drží ho launchd služba = řízené předání.
#    Drží ho jiný proces = nic neměnit.
OLD_RUN="$("${HELPER[@]}" run --key "$KEY" | awk '{print $1}')"
LOCK_RC=0; HOLDER="$("${HELPER[@]}" lock --key "$KEY")" || LOCK_RC=$?
if [ "$LOCK_RC" = 3 ]; then
  job_query "$LABEL"; JOB_PID="$JQ_PID"
  [ -n "$JOB_PID" ] && [ "$HOLDER" = "$JOB_PID" ] || die "Účet drží proces ${HOLDER:-?}, ne stálá služba (${JOB_PID:-neběží}) — nic neměním. Ověř: ps -p ${HOLDER:-0} -o command"
  HANDOFF_RC=0
  "$NODE" --import "$LOADER" "$REPO/scripts/rithmic/serviceHandoff.ts" --expect-pid "$JOB_PID" --user "$LUCID_USER" || HANDOFF_RC=$?
  # Jen 0 (čistý konec) a 4 (nejistý, služba skončila) pokračují. Cokoli jiného (1, 2, pád klienta) = nic se neukončilo.
  if [ "$HANDOFF_RC" != 0 ] && [ "$HANDOFF_RC" != 4 ]; then die "Předání neprošlo (kód $HANDOFF_RC) — běžící služba zůstává (zkus to, až nebudeš v pozici)."; fi
  if [ "$HANDOFF_RC" != 0 ] && kill -0 "$JOB_PID" 2>/dev/null; then
    die "Předání skončilo nejistě a stará služba (PID $JOB_PID) pořád běží — nic neodpojuji. Zkontroluj účet a zkus to znovu."
  fi
  if [ "$HANDOFF_RC" != 0 ]; then
    # Služba už mohla skončit: neříkat, že běží. Nová verze naběhne tak jako tak (s incidentem je bezpečnější než žádná).
    echo "POZOR: předání skončilo nejistě — stará služba už nemusí běžet. Instaluji novou; po startu zkontroluj účet a incident." >&2
  fi
elif [ "$LOCK_RC" != 0 ]; then
  die "Zámek účtu nejde ověřit — nic neměním."
else
  # Zámek TÉTO instance je volný, ale launchd úloha běží = služba jiné instance (např. změněný LUCID_USER) s možnou
  # pozicí. Nic neodpojovat (Codex 29. 11., 4. kolo, P1-1).
  job_query "$LABEL"; LIVE_PID="$JQ_PID"
  [ -z "$LIVE_PID" ] || die "Stálá služba běží (PID $LIVE_PID), ale nedrží zámek účtu $LUCID_USER — patří jiné instanci. Nic neměním; nejdřív ji ukonči mimo pozici."
fi

# 6) Starou službu odpojit (skončila předáním, nebo neběží) a ověřit, že zámek účtu je volný.
launchctl list "$LABEL" >/dev/null 2>&1 && SERVICE_BOOTED_OUT=1
launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
for _ in {1..30}; do job_query "$LABEL"; [ "$JQ_STATE" = absent ] && break; sleep 1; done
[ "$JQ_STATE" = absent ] || die "Starou službu se nepodařilo odpojit z launchd — nic dalšího nespouštím."
LOCK_RC=0; "${HELPER[@]}" lock --key "$KEY" >/dev/null || LOCK_RC=$?
[ "$LOCK_RC" = 0 ] || die "Zámek účtu po odpojení úloh pořád někdo drží — nic dalšího nespouštím (ps -ef | grep devTradeServer)."

# 7) Konfigurace, záznam nouzového zastavení (chybějící = zastaveno), starý souhlas pryč.
# Stopa předchozí instalace (konfigurace, záznam běhu, plist) = chybějící záznam zastavení se založí jako ZASTAVENO.
HAD_CONFIG=0
{ [ -f "$STATE/trading-$KEY.json" ] || [ -f "$STATE/run-$KEY.json" ] || [ -f "$PLIST" ]; } && HAD_CONFIG=1
"${HELPER[@]}" commit --from "$NEXT" --to "$STATE/trading-$KEY.json" || die "Konfiguraci nejde zapsat."
rm -f "$NEXT"
"${HELPER[@]}" init-halt --key "$KEY" --had-config "$HAD_CONFIG" || die "Záznam nouzového zastavení nejde založit."
CONSENT="$REPO/scripts/rithmic/results/live-trading-consent.json"
[ -f "$CONSENT" ] && mv "$CONSENT" "$CONSENT.ignored-$(date +%Y%m%d%H%M%S)"
# Ruční spuštění ruší blokace po odmítnutém přihlášení / opakovaných pádech (i naši značku instalace).
rm -f "$STATE/service-start-failures.json" "$STATE/read-manual-start-required"

cat > "$PLIST.new" <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array>
    <string>$NODE</string><string>--import</string><string>$LOADER</string>
    <string>scripts/rithmic/devTradeServer.ts</string>
    <string>--system</string><string>LucidTrading</string>
    <string>--user</string><string>$LUCID_USER</string>
    <string>--gateway</string><string>$GATEWAY</string>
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
  <!-- Znovu jen po chybě; blokace (odmítnuté přihlášení, vynucené odhlášení, 3 pády za hodinu / 5 za den) končí kódem 0. -->
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$LOGDIR/service.log</string>
  <key>StandardErrorPath</key><string>$LOGDIR/service.log</string>
  <key>ProcessType</key><string>Interactive</string>
</dict></plist>
PLIST_EOF
plutil -lint "$PLIST.new" >/dev/null || die "Nový plist je neplatný — stará služba zůstává odpojená, vracím ji."
mv "$PLIST.new" "$PLIST"

HOLD_NOW="$(cat "$HOLD" 2>/dev/null || true)"
[ "$HOLD_NOW" = "$HOLD_AT_START" ] || die "Služba během instalace zapsala blokaci: $HOLD_NOW — nic nespouštím, zkontroluj log a účet (Codex 29. 11., 5. kolo)."
rm -f "$HOLD" "$MARK"; MARK_OURS=0
launchctl bootstrap "$DOMAIN" "$PLIST" || die "launchd úlohu nepřijal — služba NEBĚŽÍ (zkontroluj $PLIST)."
# Návrat ke staré službě končí až s přijatým nástupcem; čtení odchází definitivně.
DONE=1; rm -f "$READ_PLIST"
# 8) Úspěch až po ověření nástupce: PID z launchd, nový běh `running`, drží zámek účtu.
if ! "${HELPER[@]}" verify --key "$KEY" --label "$LABEL" --old-run "${OLD_RUN:-none}"; then
  echo "POZOR: nová služba se neověřila — podívej se do $LOGDIR/service.log. Pozici jde zavřít v R|Trader." >&2
  exit 1
fi
# 9) Doplňování archivu z téhož checkoutu (nová verze stálou službu nezastavuje a historii při ní nestahuje).
#    Nepovede-li se, zůstane vypnuté (bezpečná strana: nic nestahuje) a vypíše se to.
if [ -x "$REPO/scripts/rithmic/install-orderflow-sync.sh" ]; then
  if "$REPO/scripts/rithmic/install-orderflow-sync.sh" >/dev/null 2>&1; then rm -f "$SYNC_PARKED"; echo "Doplňování archivu přeinstalováno."
  else echo "VAROVÁNÍ: doplňování archivu je vypnuté (starý plist odložen v $SYNC_PARKED) — spusť scripts/rithmic/install-orderflow-sync.sh ručně."; fi
fi
echo "Nainstalováno: $LABEL (commit ${COMMIT:0:8})."
# Stav obchodu podle služby (připravený / proč stojí) — úspěch instalace neznamená, že vstupy jdou.
grep -a "SKUTEČNÝ ÚČET" "$LOGDIR/service.log" 2>/dev/null | tail -1 | sed 's/^/Služba: /' || true
echo "Log: $LOGDIR/service.log · nouzové zastavení: npx tsx scripts/rithmic/haltTrading.ts on"
echo "Spárovaná zařízení (rozsah full obchoduje taky):"
"$NODE" --import "$LOADER" "$REPO/scripts/rithmic/pairDevice.ts" --port 3311 --list 2>&1 | sed 's/^/  /' || echo "  (seznam nejde načíst — npx tsx scripts/rithmic/pairDevice.ts --port 3311 --list)"
