# GT Tracker

A championship tracker for Gran Turismo 7 Custom Races, built around the [Spirit of Racing](https://github.com/voodoovaj/spiritofracing) app and [GT Integrale](https://www.gtplanet.net/forum/threads/gran-turismo-integrale-a-gt7-custom-career-is-available-now.427221/) custom career. It runs on your own computer in your web browser and makes no calls to the internet, so nothing is uploaded and nothing leaves your computer. The code was written by Claude (Anthropic's AI) under my direction.

## How to run it

**Mac** (macOS 12 or later):

1. Go to the [Releases page](../../releases) and download **GT-Tracker-mac.zip** under Assets of the newest version at the top.
2. Double-click the zip to unzip it, then drag **GT Tracker** into your **Applications** folder.
3. Right-click **GT Tracker**, choose **Open**, then **Open** again. macOS asks this once because the app is not from the App Store. After that, double-click it as normal.

Your browser opens with the app. The whole app is inside that one file, so there is nothing else to keep with it. To update, download the newest zip and replace the old app; your progress is kept (see below).

**Windows:**

1. Go to the [Releases page](../../releases) and download **GT-Tracker-windows.zip** under Assets of the newest version at the top.
2. Right-click the zip, choose **Extract All**, and open the folder it makes.
3. Double-click **GT Tracker.bat**. A black window stays open while the app runs; close it to stop. Windows may warn about an unrecognized app the first time (choose **More info**, then **Run anyway**).

**The Windows version is untested,** so if it doesn't work for you, please DM me on GTPlanet with what you saw.

Your progress is saved in your browser on your computer, so it is still there the next time you open the app, and after an update. You can also export and import save files from within the app.

If the Mac app will not open, you can start it from Terminal with `"/Applications/GT Tracker.app/Contents/MacOS/GTTracker"`, then open `localhost:8765` in your browser.

## Automatic grid scanning (Mac only for now)

The app's Watcher feature reads the Gran Turismo 7 starting grid, leaderboards, garages, and finishing positions off your screen, so you don't have to type them in. It works through the PS Remote Play app on your Mac: open and connect Remote Play, point GT Tracker at its window, and it does the rest. **Remote Play needs a spare PlayStation account,** because it connects to your console as a second player watching you play. Everything is read on your own computer and nothing leaves it.

On Windows, the app runs without the Watcher until Windows text recognition is built, so you enter grids and results by hand. Everything else works the same.

## Notes

- The files in this repository are the app's source: `index.html`, `tracker`, `portraits`, and `vendor` are the app itself, and `launchers` holds the launcher source for each system. To use the app, download it from the Releases page rather than from here.
- Photo credits for the driver portraits are on the app's Credits page.
- Unofficial fan project, not affiliated with Polyphony Digital or Sony.
- Free to use, share, and change under the MIT license (see `LICENSE`). Just keep the copyright notice.
