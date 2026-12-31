# Windows installer

Run **npm run installer** on Windows x64. It builds the app, stages it in a temporary `artifacts/hwork-win-x64-*` folder, runs the isolated smoke test on that copy and wraps it with electron-builder in `artifacts/installer/hwork-setup-<version>.exe`. The compression step takes a few minutes. The first run downloads the NSIS tools.

Open the setup program and follow the wizard. It installs for the current user without administrator rights, lets you choose the folder and adds **hwork** to the Start menu, the desktop and **Installed apps**. To install without the wizard, run `hwork-setup-<version>.exe /S`, with `/D=C:\path` last to choose the folder.

- **Updating**: raise `version` in `package.json`, make the installer again and run it. It closes hwork and replaces the previous files. There is no automatic update.
- **Uninstalling** keeps threads, connections and settings in `%APPDATA%\hwork`. Delete that folder to remove them.
- The installed app shares that profile with the checkout, so both show the same chats. Only one runs at a time.
- The program is not signed. Windows SmartScreen may show "Windows protected your PC" the first time. Choose **More info**, then **Run anyway**.
- Provider CLIs and Git are not included. Install them and sign in as usual.

`scripts/package-windows.cjs` leaves out typings, source maps, native sources and packages that Vite already bundled. Keep a package under `dependencies` only when `electron`, `server` or the database engine loads it at run time.
