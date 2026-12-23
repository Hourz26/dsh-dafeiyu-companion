#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$DIR/../../lib/assets"
OUT_DIR="$(cd "$DIR/../../lib/assets" && pwd)"
BUILD_DIR="$DIR/build"
ANDROID_JAR="${ANDROID_JAR:-/usr/lib/android-sdk/platforms/android-23/android.jar}"

rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR"

javac -source 8 -target 8 -cp "$ANDROID_JAR" -d "$BUILD_DIR" "$DIR/DafeiyuVDisplay.java"
dalvik-exchange --dex --output="$OUT_DIR/dafeiyu-vdisplay.dex" "$BUILD_DIR"
rm -rf "$BUILD_DIR"
ls -lh "$OUT_DIR/dafeiyu-vdisplay.dex"
