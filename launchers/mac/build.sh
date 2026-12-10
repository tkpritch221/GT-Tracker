#!/bin/bash
# Builds "GT Tracker.app" in this folder. Needs the Xcode command line tools (swiftc).
# The app finds index.html by looking beside itself and up to three folders above, so this
# folder (launchers/mac) sits inside the GT Tracker folder and nothing is hardcoded.
set -e
cd "$(dirname "$0")"
APP="GT Tracker.app"
rm -rf "$APP"; mkdir -p "$APP/Contents/MacOS"
swiftc -O -o "$APP/Contents/MacOS/GTTracker" GTTrackerServer.swift
cat > "$APP/Contents/Info.plist" <<'P'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>GTTracker</string>
<key>CFBundleIdentifier</key><string>local.gttracker</string>
<key>CFBundleName</key><string>GT Tracker</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSMinimumSystemVersion</key><string>12.0</string>
</dict></plist>
P
codesign --force --sign - "$APP"
echo "built: $PWD/$APP"
