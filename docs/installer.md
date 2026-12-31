# Windows installer

Run **npm run installer** on Windows x64. It builds the app, stages it in a temporary `artifacts/hwork-win-x64-*` folder, runs the isolated smoke test on that copy and wraps it with electron-builder in `artifacts/installer/hwork-setup-<version>.exe`. The compression step takes a few minutes. The first run downloads the NSIS tools.

Open the setup program and follow the wizard. It installs for the current user without administrator rights, lets you choose the folder and adds **hwork** to the Start menu, the desktop and **Installed apps**. To install without the wizard, run `hwork-setup-<version>.exe /S`, with `/D=C:\path` last to choose the folder.

- **Updating**: the installed app [updates itself](#updates). Running a newer installer by hand also works. It closes hwork and replaces the previous files.
- **Uninstalling** keeps threads, connections and settings in `%APPDATA%\hwork`. Delete that folder to remove them.
- The installed app shares that profile with the checkout, so both show the same chats. Only one runs at a time.
- The program is not signed. Windows SmartScreen may show "Windows protected your PC" the first time. Choose **More info**, then **Run anyway**.
- Provider CLIs and Git are not included. Install them and sign in as usual.

`scripts/package-windows.cjs` leaves out typings, source maps, native sources and packages that Vite already bundled. Keep a package under `dependencies` only when `electron`, `server` or the database engine loads it at run time. `playwright-core` is one, about 12 MB unpacked, because it drives the browser for [pictures of local pages](attachments.md#pictures-of-local-pages). No browser is included.

## Updates

The installed app looks for a new version in the [releases of the repository](https://github.com/Hyaxe/hwork/releases) when it opens and every few hours while a window is visible. It downloads the new version in the background and checks it against the published SHA-512. Nothing is installed until you select **Restart to update** in the status bar or in **Settings → General → Updates**.

The restart waits for replies in progress, with **Cancel** and **Restart now** in Settings. hwork then saves its work, closes, installs in the same folder without the wizard and opens again. Open terminals and connections close, as when you close hwork. A browser tab has to be opened again from hwork, because each launch has its own sign-in.

- Versions made before this feature cannot update themselves. Install the first one that has it by hand.
- The checkout and the unpacked folder of `npm run package:windows` do not update themselves. They lack `resources/app-update.yml`, which only the installer adds.
- The app needs no GitHub account or token, so the repository has to stay public.
- The hash and the installer come from the same release and the program is not signed. Whoever can publish in the repository can send code to every installed copy. Protect those accounts with two-factor sign-in.

## Publishing a version

1. Raise `version` in `package.json` with `npm version <version> --no-git-tag-version`, commit it and push it to main.
2. Run **npm run release** with the GitHub CLI signed in to an account that can write to the repository.

The script stops if there are uncommitted changes, if main on GitHub is another commit or if that version already exists. It runs the tests, the type check and the installer with its smoke test. It then publishes the release with the installer, its block map and `latest.yml`. The three files are required: the app reads `latest.yml` to find the version, and the block map lets it download only what changed. Never replace the files of a published version. Publish a higher one.
