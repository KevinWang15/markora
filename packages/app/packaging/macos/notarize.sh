#!/bin/bash
# Turn a CI-built Markora.app ZIP from this run into Developer ID signed,
# Apple-notarized, stapled, and Gatekeeper-verified ZIP and DMG downloads.
set -euo pipefail
umask 077

if [[ $# -lt 6 ]]; then
    echo "Usage: $0 <input-zip> <app-name> <bundle-id> <zip-output> <dmg-output> <expected-arch...>" >&2
    exit 1
fi

input=$1
app_name=$2
bundle_id=$3
zip_output=$4
dmg_output=$5
shift 5

script_dir=$(cd "$(dirname "$0")" && pwd)
entitlements="$script_dir/entitlements.plist"
g2_cert="$script_dir/developer-id-g2.pem"

mkdir -p "$(dirname "$zip_output")" "$(dirname "$dmg_output")"
work=$(mktemp -d "${RUNNER_TEMP:-/tmp}/markora-notarize.XXXXXXXX")
keychain="$work/signing.keychain-db"
dmg_mount="$work/dmg-mount"
original_keychains=()

cleanup() {
    if [[ -d "$dmg_mount" ]]; then
        hdiutil detach "$dmg_mount" -quiet >/dev/null 2>&1 || hdiutil detach "$dmg_mount" -force -quiet >/dev/null 2>&1 || true
    fi
    if [[ ${#original_keychains[@]} -gt 0 ]]; then
        security list-keychains -d user -s "${original_keychains[@]}" >/dev/null 2>&1 || true
    fi
    security delete-keychain "$keychain" >/dev/null 2>&1 || true
    rm -rf "$work"
}
trap cleanup EXIT

ditto -x -k "$input" "$work/input"
app="$work/input/$app_name.app"
plist="$app/Contents/Info.plist"
test "$(plutil -extract CFBundleIdentifier raw "$plist")" = "$bundle_id"
executable=$(plutil -extract CFBundleExecutable raw "$plist")
actual_archs=$(lipo -archs "$app/Contents/MacOS/$executable" | xargs -n1 | LC_ALL=C sort)
expected_archs=$(printf '%s\n' "$@" | LC_ALL=C sort)
if [[ "$actual_archs" != "$expected_archs" ]]; then
    echo "Unexpected architectures in $app_name: $actual_archs (expected: $expected_archs)" >&2
    exit 1
fi

# Capture existing user keychains so cleanup restores them cleanly.
while IFS= read -r kc; do
    kc=${kc#"${kc%%[![:space:]]*}"}
    kc=${kc#\"}
    kc=${kc%\"}
    [[ -n "$kc" ]] && original_keychains+=("$kc")
done < <(security list-keychains -d user)

keychain_password=$(openssl rand -hex 32)
security create-keychain -p "$keychain_password" "$keychain"
security set-keychain-settings -lut 3600 "$keychain"
security unlock-keychain -p "$keychain_password" "$keychain"
printf '%s' "${MAC_CERTIFICATE_P12:?}" | base64 -D > "$work/identity.p12"
security import "$work/identity.p12" -k "$keychain" -P "${MAC_CERTIFICATE_PASSWORD:?}" -T /usr/bin/codesign
rm "$work/identity.p12"
security import "$g2_cert" -k "$keychain"
security set-key-partition-list -S apple-tool:,apple: -s -k "$keychain_password" "$keychain" >/dev/null
security list-keychains -d user -s "$keychain" "${original_keychains[@]}"
identity=$(security find-identity -v -p codesigning "$keychain" |
    awk -v team="(${MAC_TEAM_ID:?})\"" '/"Developer ID Application: / && index($0, team) {print $2}')
[[ "$identity" =~ ^[0-9A-Fa-f]{40}$ ]] || { echo 'Expected exactly one Developer ID Application identity for this team.' >&2; exit 1; }

xcrun notarytool store-credentials signing --keychain "$keychain" \
    --apple-id "${MAC_NOTARY_APPLE_ID:?}" --team-id "$MAC_TEAM_ID" --password "${MAC_NOTARY_APP_PASSWORD:?}"
auth=(--keychain-profile signing --keychain "$keychain")

notarize_and_check() {
    local artifact=$1
    local label=$2
    local result_json=$3
    xcrun notarytool submit "$artifact" "${auth[@]}" --wait --timeout 30m --output-format json > "$result_json"
    local status submission
    status=$(plutil -extract status raw "$result_json")
    submission=$(plutil -extract id raw "$result_json")
    echo "Apple notarization ($label) $submission returned $status."
    if [[ "$status" != Accepted ]]; then
        xcrun notarytool log "$submission" "${auth[@]}"
        exit 1
    fi
}

sign_library() {
    local target=$1
    codesign --force --timestamp --sign "$identity" "$target"
}

sign_runtime() {
    local target=$1
    codesign --force --options runtime --timestamp --entitlements "$entitlements" --sign "$identity" "$target"
}

# Remove any quarantine or Finder metadata before signing.
xattr -cr "$app"

# 1. Sign Electron / Chromium bundle strictly inside-out with Hardened Runtime + entitlements:
#    a) All Mach-O files (dylibs, shared libraries, helper/crashpad executables), deepest first.
while IFS= read -r file; do
    if file -b "$file" | grep -q "Mach-O"; then
        case "$file" in
            *.dylib|*.so|*.node) sign_library "$file" ;;
            *) sign_runtime "$file" ;;
        esac
    fi
done < <(find "$app/Contents" -type f | awk '{ print length, $0 }' | sort -rn | cut -d" " -f2-)

#    b) Nested XPC services, deepest first.
while IFS= read -r bundle; do
    sign_runtime "$bundle"
done < <(find "$app/Contents" -type d -name "*.xpc" | awk '{ print length, $0 }' | sort -rn | cut -d" " -f2-)

#    c) Nested Helper .app bundles, deepest first.
while IFS= read -r bundle; do
    sign_runtime "$bundle"
done < <(find "$app/Contents" -type d -name "*.app" | awk '{ print length, $0 }' | sort -rn | cut -d" " -f2-)

#    d) Nested .framework bundles, deepest first.
while IFS= read -r framework; do
    sign_runtime "$framework"
done < <(find "$app/Contents" -type d -name "*.framework" | awk '{ print length, $0 }' | sort -rn | cut -d" " -f2-)

#    e) Outer Markora.app bundle.
sign_runtime "$app"
codesign --verify --deep --strict --verbose=2 "$app"

# 2. Notarize, staple, and Gatekeeper-verify the .app bundle (and produce signed ZIP).
ditto -c -k --keepParent "$app" "$work/submit.zip"
notarize_and_check "$work/submit.zip" "app" "$work/app-result.json"
xcrun stapler staple "$app"
ditto -c -k --keepParent "$app" "$zip_output"
chmod 644 "$zip_output"
ditto -x -k "$zip_output" "$work/verify"
verified="$work/verify/$app_name.app"
codesign --verify --deep --strict "$verified"
xcrun stapler validate "$verified"
spctl --assess --type execute --verbose=2 "$verified"

# 3. Build a UDZO .dmg containing the stapled .app + /Applications symlink,
#    then Developer ID sign, notarize, staple, and verify the .dmg itself.
dmg_stage="$work/dmg-stage"
mkdir -p "$dmg_stage"
chmod 755 "$dmg_stage"
ditto "$app" "$dmg_stage/$app_name.app"
ln -s /Applications "$dmg_stage/Applications"

raw_dmg="$work/$app_name.dmg"
for attempt in 1 2 3; do
    rm -f "$raw_dmg"
    if hdiutil create -volname "$app_name" -srcfolder "$dmg_stage" -ov -format UDZO -imagekey zlib-level=9 "$raw_dmg"; then
        break
    fi
    if [[ "$attempt" -eq 3 ]]; then
        echo "hdiutil create failed after 3 attempts" >&2
        exit 1
    fi
    sleep 5
done

codesign --force --timestamp --sign "$identity" "$raw_dmg"
codesign --verify --verbose=2 "$raw_dmg"
notarize_and_check "$raw_dmg" "dmg" "$work/dmg-result.json"
xcrun stapler staple "$raw_dmg"
cp "$raw_dmg" "$dmg_output"
chmod 644 "$dmg_output"

codesign --verify --verbose=2 "$dmg_output"
xcrun stapler validate "$dmg_output"
spctl --assess --type open --context context:primary-signature --verbose=2 "$dmg_output"

# Mount the finalized DMG and confirm the nested .app passes Gatekeeper too.
mkdir -p "$dmg_mount"
hdiutil attach "$dmg_output" -nobrowse -readonly -mountpoint "$dmg_mount"
codesign --verify --deep --strict "$dmg_mount/$app_name.app"
xcrun stapler validate "$dmg_mount/$app_name.app"
spctl --assess --type execute --verbose=2 "$dmg_mount/$app_name.app"
hdiutil detach "$dmg_mount" -quiet
