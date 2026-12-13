#!/usr/bin/env bash
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
BACKUP="$ROOT/.agent/runtime/000_policy_merge.original.json"
POLICY=/etc/chromium/policies/managed/000_policy_merge.json
if [[ -f "$BACKUP" ]]; then
  cp "$BACKUP" "$POLICY"
fi
rm -f /etc/chromium/policies/managed/999_browser_vfs_validation.json
