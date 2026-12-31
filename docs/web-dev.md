# The web version

**Open hwork web.cmd** and `npm run web` run `scripts/app.mjs`. It uses the same profile and runtime as Electron, and joins a runtime that is already running. Otherwise it starts one in the background, on port 5173 or a free port.

- hwork opens as an app window in Chrome, or in Edge. In a normal tab the browser keeps keys such as Ctrl+N and Ctrl+W for itself. An app window passes them on. `--tab` opens the default browser instead.
- The interface is built when `src`, `static`, `vendor` or the build settings are newer than `build`. The first start takes longer for that reason.
- The runtime ends one minute after the last window closes, together with work that is still running. Reloading or reopening within that minute continues where it was. Opened later, hwork [goes on with the replies](providers.md) it cut off.
- The launch URL holds a key that changes with every runtime. A bookmark of the address stops working after a restart, so start hwork with the launcher.
- `--demo --port 5234` opens a temporary workspace with synthetic data. `--no-open` prints the URL.

# Browser development

Run npm ci with Node 22.23 or newer. On Windows, npm run dev starts the real profile with Vite and opens your signed-in browser. npm run demo uses a fresh temporary seeded profile and scripted replies. For separate demos use different ports, for example `npm run demo -- --port 5234 --no-open`. Port 0 chooses a free port. Add `--no-watch` to disable backend restarts. UI hot reload stays active. With watching enabled, changes under electron/ or server/ interrupt active turns and reset the demo fixtures. Screenshot and browser test runs disable backend watching. Vite ignores `.svelte-kit/generated`, because every development server writes it when it starts and that reloaded the open pages of the others. Restart the server after adding a route. Open the launch URL printed in that terminal and keep it private. The redirect removes the token. Tabs on the same URL share one workspace. Ctrl+C stops a server you started.

## Screenshots and browser tests

Use installed Chrome or Edge. Each run starts its own demo on a free port with a separate Vite cache and closes it when finished.

- `npm run test:e2e`
- `node scripts/shot.mjs / artifacts/home.png 1440 900`
- `node scripts/shot.mjs "key=Control+2" artifacts/servers.png`
- `node scripts/shot.mjs "key=Control+,>Appearance" artifacts/settings.png`

Separate exact visible text clicks with >. Steps also support css=selector, key=shortcut and wait=milliseconds. For complex cases pass the path of an .mjs file exporting a default async function (page, server) with Playwright steps. The first argument can also be a local URL path. Default size is 1440 by 900. Use synthetic data only. Demo isolates hwork data and scripts provider replies. Local operations such as editing a selected file still affect the machine.
