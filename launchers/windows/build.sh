#!/bin/bash
# Builds the Windows download: release/GT Tracker (Windows)/ holding the launcher (GT Tracker.bat + GTTracker.ps1) beside the app files, so the unzipped
# folder is the whole app. The launcher finds index.html beside itself, so nothing in it changes. The developer-mode files (dev-*.js) never ship.
# Zip it for a release with: ditto -c -k --sequesterRsrc --keepParent "GT Tracker (Windows)" GT-Tracker-windows.zip   (or `zip -r`)
# Untested on real Windows.
set -e
cd "$(dirname "$0")"
SRC="$PWD/../.."; OUT="$SRC/../release"; mkdir -p "$OUT"; OUT="$(cd "$OUT" && pwd)"
DIR="$OUT/GT Tracker (Windows)"
rm -rf "$DIR"; mkdir -p "$DIR"
cp -p "GT Tracker.bat" "GTTracker.ps1" "$DIR/"
cp -Rp "$SRC/index.html" "$SRC/tracker" "$SRC/vendor" "$SRC/portraits" "$DIR/"
rm -f "$DIR/tracker/"dev-*.js
echo "built: $DIR"
