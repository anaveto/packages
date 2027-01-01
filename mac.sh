#!/bin/bash
# The page on this Mac: http://localhost:8410, there after each login, whatever ends the server. Other devices on the same network open it by the link of "To another device".
#
#   ./mac.sh         sets it up from this folder, or anew after a change of the server (the page and the script are read at each load)
#   ./mac.sh update  takes what is new on GitHub's main, for example the newer engine that the monthly job there has tested; runs daily at 11:10
#   ./mac.sh off     takes it away
set -euo pipefail
export PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
cd "$(dirname "$0")"; here="$PWD"; name=com.anaveto.parcels; agents=~/Library/LaunchAgents; log=~/Library/Logs/parcels.log; me="gui/$(id -u)"

agent() { # LABEL, the keys of its own
  cat > "$agents/$1.plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
	<key>Label</key><string>$1</string>
	$2
	<key>StandardErrorPath</key><string>$log</string>
	<!-- Without it launchd holds the program back: npm ci alone took over 3 minutes. -->
	<key>ProcessType</key><string>Interactive</string>
</dict></plist>
P
  plutil -lint -s "$agents/$1.plist"; gone "$1"; launchctl bootstrap "$me" "$agents/$1.plist"
}
# launchd lets go of a program a moment after it was told to.
gone() { launchctl bootout "$me/$1" 2> /dev/null || true; for _ in $(seq 50); do launchctl print "$me/$1" > /dev/null 2>&1 || return 0; sleep 0.1; done; }

# Older ones can run in a circle and take all memory when a company breaks off an HTTP/2 connection (nodejs/node#67363): 32 GB on 29 December 2026.
sound() { node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 26 || a === 26 && b >= 15 || a === 24 && b >= 24 ? 0 : 1)' || { echo "Node $(node --version) has a fault that takes all memory: 26.15 or 24.24 at least (brew upgrade node)"; exit 1; }; }

case "${1:-}" in
  off) gone $name; gone $name-update; rm -f "$agents/$name.plist" "$agents/$name-update.plist" ;;
  update)
    git fetch -q origin main; new="$(git rev-parse origin/main)"
    [ "$(cat dist/of 2> /dev/null)" = "$new" ] && exit 0
    git merge -q --ff-only origin/main; npm ci --ignore-scripts --no-audit --no-fund > /dev/null; npm run -s build; echo "$new" > dist/of
    launchctl kickstart -k "$me/$name"; echo "$(date -u '+%F %T') now $(git log -1 --format='%h %s')" >&2 ;;
  '')
    sound; [ -d node_modules ] || npm ci --ignore-scripts --no-audit --no-fund; npm run -s build; git rev-parse HEAD > dist/of
    agent $name "<key>ProgramArguments</key><array><string>$(command -v node)</string><string>$here/server.mjs</string></array>
	<key>EnvironmentVariables</key><dict><key>IDLE_MINUTES</key><string>10</string><key>LIST</key><string>$HOME/.local/state/packages-list</string></dict>
	<key>RunAtLoad</key><true/>
	<key>KeepAlive</key><true/>"
    agent $name-update "<key>ProgramArguments</key><array><string>$here/mac.sh</string><string>update</string></array>
	<key>StartCalendarInterval</key><dict><key>Hour</key><integer>11</integer><key>Minute</key><integer>10</integer></dict>"
    curl -s -o /dev/null --retry 20 --retry-connrefused --retry-delay 1 http://localhost:8410/ && echo "http://localhost:8410" ;;
  *) sed -n '2,8p' "$0"; exit 1 ;;
esac
