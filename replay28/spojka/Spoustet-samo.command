#!/bin/zsh
# Zapne Astru při každém přihlášení do Macu, bez okna Terminálu. Vypnutí: Spoustet-samo.command vypnout
set -eu
cd "${0:A:h}"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
name=com.alphatrade.astra
plist="$HOME/Library/LaunchAgents/$name.plist"
launchctl bootout "gui/$UID/$name" 2>/dev/null || true
if [[ "${1:-}" == vypnout ]]; then rm -f "$plist"; print "Astra se už sama spouštět nebude."; exit 0; fi
node="$(command -v node)" || { print "Chybí Node.js 22.13 nebo novější."; exit 1; }
logs="$HOME/Library/Logs/AlphaTrade"
mkdir -p "$logs" "${plist:h}"
cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$name</string>
  <key>ProgramArguments</key><array>
    <string>$node</string><string>$PWD/server.mjs</string><string>$PWD/dist</string><string>4721</string>
    <string>--claude</string><string>--plan</string>
  </array>
  <key>WorkingDirectory</key><string>$PWD</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$PATH</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$logs/astra.log</string>
  <key>StandardErrorPath</key><string>$logs/astra.log</string>
</dict></plist>
PLIST
/usr/bin/plutil -lint -s "$plist"
# Po odhlášení předchozí verze chvíli trvá, než ji systém pustí znovu.
for try in 1 2 3 4 5; do launchctl bootstrap "gui/$UID" "$plist" 2>/dev/null && { print "Astra běží a bude se spouštět sama."; exit 0; }; sleep 1; done
print "Spuštění se nepovedlo. Podrobnosti: $logs/astra.log"; exit 1
