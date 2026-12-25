# Dreamy Chapter Saver — Desktop

A standalone version of the Dreamy Chapter Saver extension (bundle 1.14.0) for Windows and Mac. It is one window: a sidebar on the left, and the Dreamy Translations site on the right. You sign in once, open a chapter, choose what to save, and it writes one EPUB per chapter to a folder you pick. No Chrome, no extensions, no downloads prompt.

The export code is the same code as your extension: the readiness checks (text, every image decoded, content unchanged for 700 ms, a second check just before capture), Save as eBook's extraction and EPUB builder, and the WebP conversion. Only the parts that depended on Chrome were replaced.

## Install

Download the latest build from the public downloads page, [dreamy-chapter-saver-releases](https://github.com/DeadOblivion78/dreamy-chapter-saver-releases/releases/latest) (also on this repository's **Releases** page).

- **Windows**: `Dreamy-Chapter-Saver-<version>-win-x64.exe` is the installer. The `win-portable.exe` runs without installing. Windows SmartScreen may warn because the app is not signed by a publisher: click **More info**, then **Run anyway**.
- **Mac**: open the `.dmg` that matches your Mac (`arm64` for Apple silicon M1–M4, `x64` for Intel) and drag the app to Applications. The app is not notarized by Apple, so the first time, right-click it and choose **Open**, then **Open** again. If macOS says the app is damaged, run `xattr -cr "/Applications/Dreamy Chapter Saver.app"` in Terminal once.

## Updates

The app checks the downloads page when it starts and every 6 hours (Settings > Updates, or File > Check for updates…). A prompt or restart never interrupts a saving run or a batch of EPUBs.

- **Most versions (from 2.12.0)** change only the app's own code. The installed app and the portable `.exe` both download just that (about half a megabyte), check it, and use it after a quick restart, or the next time you open the app. No installer runs. If the new version does not start properly, the app goes back to the one that worked and says so.
- **Now and then a version needs a new Electron**, the program around the code. Then the Windows installer version downloads the full update in the background and installs it without any windows when you restart or quit. The portable `.exe` cannot replace itself, so it says so and **Download** fetches the new file. Settings are kept.

How it works: `boot.js` starts the newest code that is intact and fits the installed program, either the built-in copy or one in the `app-code` folder of the app's user data. `scripts/code-package.js` makes the small update (`…-code.asar.gz` and `app-update.json`) from the finished build. Its "shell" id is the Electron version plus a hash of `boot.js`; when either changes, installed apps take the full installer by themselves, nothing has to be set for a release. Windows' list of installed apps keeps showing the version of the last full install.

The source stays private; only the installers and the update files (`latest*.yml`, `.blockmap`, `app-update.json`, `-code.asar.gz`) are published to the public repo. Publishing needs the `RELEASES_TOKEN` Actions secret (fine-grained token, Contents: read and write on `dreamy-chapter-saver-releases`). Without it the build still publishes here and warns.

## Size

Only English Chromium language files are shipped, installers use maximum compression, and Windows gets one installer per CPU instead of an extra combined x64 + ARM installer. Most of the size is Electron's own copy of Chromium.

## Run from source

You need Node.js 20 or newer.

    npm install
    npm start

To build installers yourself: `npm run dist:win` on Windows, `npm run dist:mac` on a Mac. Pushing to `main` builds on GitHub and publishes the release for the version in `package.json`; bump the version for a new release. Mac builds are paused for now, so releases are Windows only: set the repository variable `BUILD_MAC` to `true` (Settings > Secrets and variables > Actions > Variables) to build Mac again, or run the workflow by hand with "Also build the Mac app" ticked for one release. While paused, the Mac app finds no update and says so.

On Linux, if Electron stops with a sandbox error, run `npx electron . --no-sandbox`.

## Use it

1. The site opens in the right-hand pane. Sign in the way you normally do. The session is kept between runs.
2. Open a numbered chapter, such as `/novel/<story>/chapter/1`.
3. In the sidebar choose the chapters (same five options as the extension), how many chapters to work on at once, and whether to convert images to WebP.
4. Click **Start saving**. Files go to the folder shown under **Save EPUB files to**. Click **Change…** to pick another one. The default is `Downloads/Dreamy Chapters`.
5. **Stop saving** or **Esc** stops the run. Navigating the page by hand during a run also stops it.

If a file name already exists, the new one gets ` (1)`, ` (2)` and so on, as Chrome does.

## Page styles

Chapters are styled the way Save as eBook — Dreamy Personal styles them. The app runs the extension's own Style Library code. Before a chapter is captured, every enabled style is put on the page. Whatever the styles hide (navigation, sidebars, footers, comments, banners and so on) is left out of the EPUB, and the styles' CSS becomes the chapter's stylesheet.

- The app starts with the styles exported from your extension (`styles/default-styles.json`): 12 cleanup styles on, the reading themes off.
- **Page styles** in the sidebar lets you switch single styles on or off, **Import styles…** loads another export from the extension (it replaces the current set), and **Reset to defaults** goes back to the shipped set.
- If a style rule would hide the chapter text itself (for example a broad `div.grid` rule that matches the site's chapter layout), that rule is left off for that chapter and the rest of the style still applies. The finished run lists which rules were left off.
- **Keep the page's colours and fonts** and **Reader mode** are the same two switches as in the extension's popup. Reader mode is on by default, matching your extension's setting: on Dreamy pages the full-page capture can lose the chapter text, and Readability keeps it. Colours and fonts are off.

## Chapter titles

**Shorten titles to "Chapter …"** drops the series name and " - Dreamy Translations": "Climbing the Tower with 13 Mythic Traits - Chapter 1: Too Many Mythic-Rank Traits (1) - Dreamy Translations" becomes "Chapter 1: Too Many Mythic-Rank Traits (1)". Each place has its own switch (all on by default); a place that is off keeps the full page title:

- **File name** (`Chapter 1_ Too Many Mythic-Rank Traits (1).epub`; a colon cannot be in a file name)
- **Chapter heading inside the book** (also the page title readers show)
- **Table of contents**
- **Book title shown in your library** (the EPUB's title metadata)

## Chapters that lose their text

**Cause found in 2.6.** The site streams each chapter into a hidden box and moves it into place from a `requestAnimationFrame` callback. The app's extra pages (used to work on several chapters at once) are not painted, so that callback never ran: the chapter text sat in the page, readable by script but not displayed, and the capture saw an empty page. The app now treats text in a hidden box as not ready and finishes the move itself by calling the page's own reveal function (`$RV`), then captures once the chapter is on screen and unchanged for 700 ms.

Safety nets, in case something else goes wrong:

- Before an EPUB is written, the app compares what was captured with the text in the chapter box on the page. If the capture holds under half of it, the app captures again (after a second, with Reader mode, and finally from the chapter box alone) and the run summary says so.
- A finished EPUB under 30 words, or with far fewer words than its page, is deleted and the run stops. Turn off **Stop if a chapter has under 30 words** under Page styles if you have real chapters that short.
- When a capture comes up short, one report per run (`_reports/chapter-N-….json`) is written to the save folder. **File > Save page report** writes the same report for the page you are looking at.

## Shorten titles in EPUBs you already have

The sidebar has three tabs: **Save chapters**, **Existing EPUBs** and **Settings** (title switches, speed, images, page styles).

On **Existing EPUBs**, drop folders or EPUB files on the box, or use **Add folders…** (pick several at once, or repeat it) and **Add EPUBs…**. Subfolders are scanned. The app shows how many books would change with a few before/after examples, and applies the four "Shorten titles" switches from Settings, so nothing is downloaded again. Only the title text in the places you switch on is edited; the chapter text, images and styling are not touched.

- **Save copies** (default): the originals stay as they are. Pick any destination with **Change destination…** (default: `Shortened titles` inside your save folder). Every folder you added gets a same-named folder in the destination, subfolders included, with its shortened EPUBs inside. Two added folders with the same name become `Name` and `Name (2)`. Single files go into a folder named after the folder they came from.
- **Replace the originals**: rewrites each changed EPUB in place (and renames it if "File name" is on). The app asks you to confirm first, and this cannot be undone.
- Progress bars show the scan (folders searched, EPUBs found so far), the title check, and the saving or replacing (done of total, with the file being worked on). Updates are throttled, so batches of hundreds stay smooth.
- Checking and rebuilding books runs on several CPU cores at once: three quarters of the CPU's threads, at most 16 (12 on an 8-core, 16-thread CPU). One part of the app still does all the writing, in list order, and every rebuilt book is still checked before it is written.
- Books that are already short are left alone, so it is safe to run twice. A book that cannot be read is reported and skipped.

## Tests

`npm test` (under `xvfb-run` on Linux) runs the app against a local mock of the site: ranges, custom lists, "current + last" ending at the last or a locked chapter, stop, Escape and manual navigation. `node test/updater.js` (also part of `npm test`) checks the self-update logic with a fake updater. `xvfb-run -a node test/epub.js` checks the existing-EPUB tool (copies, replace, switches, second run). `xvfb-run -a node test/epub-pool.js` checks its multi-core side (order, name clashes, damaged books, crashed workers, closing half-way); set `DREAMY_TEST_APP` to a built app to run it on that. CI does so on the Windows build.

## What changed from the extension

| Extension | Desktop app |
| --- | --- |
| Two extensions joined by a bridge | One app, plain function calls |
| Chrome side panel | Sidebar in the app window |
| Chrome downloads | Files written straight to your folder; each file's size is checked against what was built |
| Chrome tabs and background tabs, one export at a time | Up to 8 hidden pages, exporting in parallel |
| Service worker polling every 150–500 ms | Run state lives in the app; only the active page is polled |
| Per-page content script ticking every 500 ms | Nothing runs on the page except while exporting |

## Not carried over

- Save as eBook's own menus, chapter editor, style editor and review-before-saving. Styles can be switched on and off and imported, but not edited here.

## Safety notes

- The app only runs its export code on `https://dreamy-translations.com`, only in the top page, and only answers requests from its own sidebar.
- Pages cannot ask for camera, microphone, location and similar permissions.
- Links to other sites open in a small window that shares the session (for sign-in pop-ups). Same-site links stay in the page.
- Like the extension, it stops at locked or missing chapters. It does not try to get around them.

## Licence

The EPUB and extraction code in `vendor/fork` comes from Save as eBook by Alexandru Adam (MIT, `vendor/fork/LICENSE`, upstream commit 8a8c030db758efdfedb09d675eceab76d7836d86), with the Dreamy-specific changes from your bundle.
