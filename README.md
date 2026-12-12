# Dreamy Chapter Saver — Desktop

A standalone version of the Dreamy Chapter Saver extension (bundle 1.14.0). It is one window: a sidebar on the left, and the Dreamy Translations site on the right. You sign in once, open a chapter, choose what to save, and it writes one EPUB per chapter to a folder you pick. No Chrome, no extensions, no downloads prompt.

The export code is the same code as your extension: the readiness checks (text, every image decoded, content unchanged for 700 ms, a second check just before capture), Save as eBook's extraction and EPUB builder, and the WebP conversion. Only the parts that depended on Chrome were replaced.

## Run it

You need Node.js 20 or newer.

    npm install
    npm start

To make an installer for your system (not tested here):

    npm run dist

On Linux, if Electron stops with a sandbox error, run `npx electron . --no-sandbox` or enable unprivileged user namespaces.

## Use it

1. The site opens in the right-hand pane. Sign in the way you normally do. The session is kept between runs.
2. Open a numbered chapter, such as `/novel/<story>/chapter/1`.
3. In the sidebar choose the chapters (same five options as the extension), the speed, and whether to convert images to WebP.
4. Click **Start saving**. Files go to the folder shown under **Save EPUB files to**. Click **Change…** to pick another one. The default is `Downloads/Dreamy Chapters`.
5. **Stop saving** or **Esc** stops the run. Navigating the page by hand during a run also stops it.

If a file name already exists, the new one gets ` (1)`, ` (2)` and so on, as Chrome does.

## Speeds

- **Standard**: one page, one chapter at a time.
- **Fast**: loads the next chapter in a hidden page while the current one is exported.
- **Turbo**: up to two chapters ahead. In "Current chapter + last" a chapter is only followed once its own text is ready and it is not the last one.

Exports are always one at a time and in order. The site may record a visit to a chapter that was loaded ahead, even if you stop early.

## What changed from the extension

| Extension | Desktop app |
| --- | --- |
| Two extensions joined by a bridge | One app, plain function calls |
| Chrome side panel | Sidebar in the app window |
| Chrome downloads | Files written straight to your folder; each file's size is checked against what was built |
| Chrome tabs and background tabs | Hidden pages inside the app (Fast and Turbo) |
| Service worker polling every 150–500 ms | Run state lives in the app; only the active page is polled |
| Per-page content script ticking every 500 ms | Nothing runs on the page except while exporting |

## Not carried over

- Save as eBook's own menus, chapter editor, style library and review-before-saving. Only the one-click chapter export is here.
- Site styles and reader mode are off, as in a fresh extension install.

## Safety notes

- The app only runs its export code on `https://dreamy-translations.com`, only in the top page, and only answers requests from its own sidebar.
- Pages cannot ask for camera, microphone, location and similar permissions.
- Links to other sites open in a small window that shares the session (for sign-in pop-ups). Same-site links stay in the page.
- Like the extension, it stops at locked or missing chapters. It does not try to get around them.

## Licence

The EPUB and extraction code in `vendor/fork` comes from Save as eBook by Alexandru Adam (MIT, `vendor/fork/LICENSE`, upstream commit 8a8c030db758efdfedb09d675eceab76d7836d86), with the Dreamy-specific changes from your bundle.
