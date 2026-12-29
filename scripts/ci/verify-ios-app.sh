#!/usr/bin/env bash
# Checks a signed iOS package before anyone relies on it: the app and its
# widget are both signed, share the app group, and the app can receive
# production push notifications. Usage: verify-ios-app.sh <path to .ipa>
set -euo pipefail

ipa="$1"
directory="$(mktemp -d)"
trap 'rm -rf "$directory"' EXIT
unzip -q "$ipa" -d "$directory"
app="$directory/Payload/Genfeed.app"
widget="$app/PlugIns/ExpoWidgetsTarget.appex"

entitlement() {
  codesign -d --entitlements - --xml "$1" 2>/dev/null |
    plutil -extract "$2" raw -o - - 2>/dev/null || true
}
expect() {
  if [ "$2" != "$3" ]; then
    echo "::error::$1 is '$2', expected '$3'"
    exit 1
  fi
}

codesign --verify --deep --strict "$app"
expect 'Push environment' "$(entitlement "$app" aps-environment)" production
for bundle in "$app" "$widget"; do
  expect "App group of $(basename "$bundle")" \
    "$(entitlement "$bundle" 'com\.apple\.security\.application-groups.0')" \
    group.ai.genfeed.mobile
done
echo "Signed: $(plutil -extract CFBundleShortVersionString raw "$app/Info.plist")"
