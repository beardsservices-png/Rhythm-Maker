#!/usr/bin/env bash
# Build the StudioView Android TV app (public/apps/StudioView.apk) with the plain
# Android build tools: no Gradle, no Android Studio, nothing downloaded at build time.
#
# Needs: a JDK (17+) and an Android SDK with one platform and build-tools, e.g.
#   sdkmanager "platforms;android-35" "build-tools;35.0.0"
# ANDROID_HOME points at the SDK (default ~/android-sdk).
#
# Signing: STUDIOVIEW_KEYSTORE (+ STUDIOVIEW_KEYSTORE_PASSWORD) signs with that key.
# Without it a throwaway key is made for this build. A different key than the one on
# the TV just means the old app is removed first (install-tv-app.ps1 does that), which
# signs the TV out of the Studio once. Never commit a keystore: this repo is public.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
SDK="${ANDROID_HOME:-$HOME/android-sdk}"
PLATFORM="$(ls -d "$SDK"/platforms/android-* | sort -V | tail -1)"
TOOLS="$(ls -d "$SDK"/build-tools/* | sort -V | tail -1)"
JAR="$PLATFORM/android.jar"
OUT="${1:-$HERE/../public/apps/StudioView.apk}"
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT

echo "platform: $(basename "$PLATFORM")  build-tools: $(basename "$TOOLS")"

# 1. resources + manifest -> unsigned apk shell, and R.java
"$TOOLS/aapt2" compile --dir "$HERE/res" -o "$W/res.zip"
mkdir -p "$W/gen" "$W/classes" "$W/dex"
"$TOOLS/aapt2" link -I "$JAR" --manifest "$HERE/AndroidManifest.xml" \
  --java "$W/gen" -o "$W/app.apk" "$W/res.zip"

# 2. Java -> classes -> dex (d8 also turns the lambdas into plain classes)
javac -nowarn -Xlint:-options -source 8 -target 8 -encoding UTF-8 -bootclasspath "$JAR" \
  -d "$W/classes" $(find "$HERE/src" "$W/gen" -name '*.java')
"$TOOLS/d8" --release --min-api 21 --lib "$JAR" --output "$W/dex" $(find "$W/classes" -name '*.class')
(cd "$W/dex" && zip -q -X "$W/app.apk" classes.dex)

# 3. align + sign
"$TOOLS/zipalign" -p -f 4 "$W/app.apk" "$W/aligned.apk"
KS="${STUDIOVIEW_KEYSTORE:-}"
# The kept key lives in Railway (Rhythm-Maker service variables), never in this public repo:
# STUDIOVIEW_KEYSTORE_B64 = the .p12, base64.
if [ -z "$KS" ] && [ -n "${STUDIOVIEW_KEYSTORE_B64:-}" ]; then KS="$W/kept.p12"; printf %s "$STUDIOVIEW_KEYSTORE_B64" | base64 -d > "$KS"; fi
PASS="${STUDIOVIEW_KEYSTORE_PASSWORD:-}"
if [ -z "$KS" ]; then
  KS="$W/throwaway.p12"; PASS="studioview-$RANDOM$RANDOM"
  keytool -genkeypair -keystore "$KS" -storetype PKCS12 -storepass "$PASS" -keypass "$PASS" \
    -alias studioview -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=BHS StudioView" >/dev/null 2>&1
  echo "signed with a throwaway key (set STUDIOVIEW_KEYSTORE to keep one key across builds)"
fi
mkdir -p "$(dirname "$OUT")"
"$TOOLS/apksigner" sign --ks "$KS" --ks-pass "pass:$PASS" --ks-key-alias studioview --out "$OUT" "$W/aligned.apk"
rm -f "$OUT.idsig"
"$TOOLS/apksigner" verify "$OUT"
echo "built: $OUT ($(wc -c < "$OUT") bytes)"
