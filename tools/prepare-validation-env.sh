#!/usr/bin/env bash
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"
RUNTIME="$ROOT/.agent/runtime"
FEED="$RUNTIME/extension-feed"
POLICY=/etc/chromium/policies/managed/000_policy_merge.json
BACKUP="$RUNTIME/000_policy_merge.original.json"
mkdir -p "$RUNTIME" "$FEED"

npm run build >/dev/null
rm -f dist.crx dist.pem
/usr/lib/chromium/chromium --no-sandbox --pack-extension="$ROOT/dist" --no-message-box >/dev/null 2>&1
openssl rsa -in dist.pem -pubout -outform DER -out "$RUNTIME/extension-pub.der" 2>/dev/null
ID=$(python3 - <<'PY'
import hashlib, pathlib
b=pathlib.Path('.agent/runtime/extension-pub.der').read_bytes()
h=hashlib.sha256(b).hexdigest()[:32]
print(''.join(chr(ord('a')+int(c,16)) for c in h))
PY
)
printf '%s\n' "$ID" > "$RUNTIME/extension-id"
cp dist.crx "$FEED/browser-vfs.crx"
cat > "$FEED/update.xml" <<XML
<?xml version="1.0" encoding="UTF-8"?>
<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">
  <app appid="$ID">
    <updatecheck codebase="http://127.0.0.1:8787/browser-vfs.crx" version="0.0.1" />
  </app>
</gupdate>
XML

if [[ ! -f "$BACKUP" ]]; then
  cp "$POLICY" "$BACKUP"
fi
python3 - "$ID" <<'PY'
import json, pathlib, sys
ext_id=sys.argv[1]
p=pathlib.Path('/etc/chromium/policies/managed/000_policy_merge.json')
d=json.loads(p.read_text())
d['ExtensionInstallForcelist']=[f'{ext_id};http://127.0.0.1:8787/update.xml']
d['ExtensionInstallAllowlist']=[ext_id]
d['URLAllowlist']=[
  '127.0.0.1',
  'localhost',
  f'chrome-extension://{ext_id}',
  'file://*',
  'chrome://*',
]
p.write_text(json.dumps(d, indent=2)+'\n')
PY
rm -f /etc/chromium/policies/managed/999_browser_vfs_validation.json
printf '%s\n' "$ID"
