#!/usr/bin/env bash
# Runs the button-mapping check on a plain JVM (Keys.java uses only Android constants).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
SDK="${ANDROID_HOME:-$HOME/android-sdk}"
JAR="$(ls -d "$SDK"/platforms/android-* | sort -V | tail -1)/android.jar"
W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT
javac -nowarn -Xlint:-options -source 8 -target 8 -bootclasspath "$JAR" -d "$W" "$HERE/../src/com/bhs/studioview/Keys.java" "$HERE/KeysCheck.java"
java -cp "$W" com.bhs.studioview.KeysCheck
