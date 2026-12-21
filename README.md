# GT Tracker

A championship tracker for Gran Turismo 7 Custom Races, built around the [Spirit of Racing](https://github.com/voodoovaj/spiritofracing) app and [GT Integrale](https://www.gtplanet.net/forum/threads/gran-turismo-integrale-a-gt7-custom-career-is-available-now.427221/) custom career. It runs on your own computer in your web browser. Nothing is uploaded and nothing leaves your computer. The code was written by Claude (Anthropic's AI) under my direction.

## How to run it

1. Click the green **Code** button above, choose **Download ZIP**, and unzip it.
2. Open the unzipped folder, then `launchers`, then your system's folder:
   - **Mac:** open `mac` and double-click **GT Tracker**. The first time, macOS may say it can't verify the developer. Right-click **GT Tracker**, choose **Open**, then **Open** again. You only have to do this once.
   - **Windows:** open `windows` and double-click **GT Tracker.bat**. A black window stays open while the app runs; close it to stop. Windows may warn about an unrecognized app the first time (choose **More info**, then **Run anyway**). **This launcher is untested,** so if it doesn't work for you, please open an issue and say what you saw.

For quick access, make a shortcut: on a Mac, right-click **GT Tracker**, choose **Make Alias**, and drag the alias to your Desktop, Dock, or wherever you like. On Windows, right-click **GT Tracker.bat**, choose **Send to**, then **Desktop (create shortcut)**. The original has to stay inside the unzipped folder, but the shortcut can live anywhere.

Your browser opens with the app. Keep the unzipped folder together, because the launcher finds the app files beside itself. Your progress is saved in your browser on your computer, and you can export/import save files from within the app.

## Automatic grid scanning (Mac only for now)

The app's Watcher reads the Gran Turismo 7 starting grid, leaderboards, garages, and finishing positions off your screen, so you don't have to type them in. It works through the PS Remote Play app on your Mac: open Remote Play, point GT Tracker at its window, and it does the rest. **Remote Play needs a spare PlayStation account,** because it connects to your console as a second player watching you play. Everything is read on your own computer and nothing leaves it.

On Windows, the app runs without the Watcher until Windows text recognition is built, so you enter grids and results by hand. Everything else works the same.

## Notes

- The other folders (`tracker`, `portraits`, `vendor`) are the app's own files. There's nothing to do with them.
- Photo credits for the driver portraits are on the app's Credits page.
- Unofficial fan project, not affiliated with Polyphony Digital or Sony.
- Free to use, share, and change under the MIT license (see `LICENSE`). Just keep the copyright notice.
