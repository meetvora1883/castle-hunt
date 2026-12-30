#!/usr/bin/env bash
# Usage: ./build-apk.sh "App Name" 1.0.0 owner/repo
# Needs JDK 17, Android SDK, Gradle 8.9+ and KEYSTORE_FILE, KEYSTORE_PASSWORD, KEY_ALIAS, KEY_PASSWORD
set -e
cd "$(dirname "$0")/android"
GRADLE_BIN="./gradlew"
if [ ! -x "$GRADLE_BIN" ]; then GRADLE_BIN="gradle"; fi
"$GRADLE_BIN" assembleRelease "-PappName=${1:-Castle Hunt}" "-PappVersion=${2:-1.0.0}" "-Prepo=${3:-meetvora1883/castle-hunt}"
echo "APK: android/app/build/outputs/apk/release/app-release.apk"
