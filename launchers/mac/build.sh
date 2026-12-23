#!/bin/bash
# Builds the Mac launcher with the app inside it: release/GT Tracker.app (next to app/, never inside it, so app/ carries no second copy).
# Needs the Xcode command line tools (swiftc, lipo). One universal app: Apple Silicon and Intel, running on macOS 12 and later (the target is set per
# build, because swiftc otherwise stamps the minimum with the macOS of the Mac that built it, which locked older Macs out).
# The app files (index.html, tracker/, vendor/, portraits/) are copied into Contents/Resources/app, so a downloaded copy has nothing loose beside it
# to lose. The developer-mode files (dev-*.js) never ship. Zip it for a release with: ditto -c -k --sequesterRsrc --keepParent "GT Tracker.app" GT-Tracker-mac.zip
set -e
cd "$(dirname "$0")"
SRC="$PWD/../.."; OUT="$SRC/../release"; mkdir -p "$OUT"; OUT="$(cd "$OUT" && pwd)"
APP="$OUT/GT Tracker.app"
rm -rf "$APP"; mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/app"
swiftc -O -target arm64-apple-macos12.0 -o "$APP/Contents/MacOS/GTTracker-arm64" GTTrackerServer.swift
swiftc -O -target x86_64-apple-macos12.0 -o "$APP/Contents/MacOS/GTTracker-x86_64" GTTrackerServer.swift
lipo -create -output "$APP/Contents/MacOS/GTTracker" "$APP/Contents/MacOS/GTTracker-arm64" "$APP/Contents/MacOS/GTTracker-x86_64"
rm "$APP/Contents/MacOS/GTTracker-arm64" "$APP/Contents/MacOS/GTTracker-x86_64"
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
cp -Rp "$SRC/index.html" "$SRC/tracker" "$SRC/vendor" "$SRC/portraits" "$APP/Contents/Resources/app/"
rm -f "$APP/Contents/Resources/app/tracker/"dev-*.js
codesign --force --sign - "$APP"
echo "built: $APP"
