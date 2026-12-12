# Dreamy Chapter Saver — Desktop

A standalone version of the Dreamy Chapter Saver extension (bundle 1.14.0) for Windows and Mac. It is one window: a sidebar on the left, and the Dreamy Translations site on the right. You sign in once, open a chapter, choose what to save, and it writes one EPUB per chapter to a folder you pick. No Chrome, no extensions, no downloads prompt.

The export code is the same code as your extension: the readiness checks (text, every image decoded, content unchanged for 700 ms, a second check just before capture), Save as eBook's extraction and EPUB builder, and the WebP conversion. Only the parts that depended on Chrome were replaced.

## Install

Download the latest build from the repository's **Releases** page (or the **Actions** tab, newest "Build installers" run).

- **Windows**: `Dreamy-Chapter-Saver-<version>-win-x64.exe` is the installer. The `win-portable.exe` runs without installing. Windows SmartScreen may warn because the app is not signed by a publisher: click **More info**, then **Run anyway**.
- **Mac**: open the `.dmg` that matches your Mac (`arm64` for Apple silicon M1–M4, `x64` for Intel) and drag the app to Applications. The app is not notarized by Apple, so the first time, right-click it and choose **Open**, then **Open** again. If macOS says the app is damaged, run `xattr -cr "/Applications/Dreamy Chapter Saver.app"` in Terminal once.

## Run from source

You need Node.js 20 or newer.

    npm install
    npm start

To build installers yourself: `npm run dist:win` on Windows, `npm run dist:mac` on a Mac. Pushing to `main` builds both on GitHub; pushing a tag such as `v2.0.1` also publishes them as a release.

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

Before an EPUB is written, the app checks that it holds at least half of the chapter text shown on the page. If not, it waits a second and captures again (twice), then tries Reader mode. If the text is still missing, the run stops instead of saving a near-empty book, and a report (`_reports/chapter-N-….json`: the page's markup and how the boxes around the chapter are displayed) is written to the save folder. **File > Save page report** writes the same report for the page you are looking at.



Version 2.0 works on several chapters at the same time. Each one gets its own hidden page that loads it, waits for the text and images, and builds and writes its EPUB, independently of the others.

- **Chapters at once**: 1 to 8, default 4. More is faster until your connection or the site becomes the limit; each page uses roughly 150–300 MB of memory.
- **Skip ads and trackers while saving** (on by default): advertising, analytics and video requests are not loaded in the pages used for saving. Ordinary browsing is unaffected.
- A chapter no longer waits for the whole page (ads, analytics) to finish loading. The readiness checks decide when the chapter itself is complete.
- Results appear in the sidebar in chapter order, whatever order they finish in.

Against the local mock site used by the tests (slow ad script, 0.6 s page, 0.4 s images), 8 chapters took 35 s in 1.14 Standard, 23 s in 1.14 Turbo, and 6.4 s in 2.0 with 4 at once. 24 chapters with 8 at once took 13 s. Real times depend on the site and your connection.

What stays the same: every chapter still gets the full readiness check (text, every image decoded, content unchanged for 700 ms, a second check just before capture). In **Current chapter + last**, a chapter is only exported once every chapter before it is known to be available, so the run still ends at a locked or missing chapter or at "No next chapter", as before. The site may record visits to chapters that were loaded ahead, even if you stop early.

## Tests

`npm test` (under `xvfb-run` on Linux) runs the app against a local mock of the site: ranges, custom lists, "current + last" ending at the last or a locked chapter, stop, Escape and manual navigation.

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
