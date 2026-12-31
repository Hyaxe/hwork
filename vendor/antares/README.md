# Antares SQL sources

The database engine of hwork is built from these files. They come from [Antares SQL](https://github.com/antares-sql/antares), commit `34d3d54` (v1.1.0-beta.2), MIT License, © 2020 Fabio Di Stasio. The license is in `LICENSE` and ships with the packaged application.

Only the drivers and the shared logic are here: `src/main/libs`, `src/main/workers`, `src/main/ipc-handlers` and `src/common`. The AI agent, updates, shortcuts, themes and the Vue interface were left out. hwork has its own interface.

Changes made in hwork:

- `ipc-handlers/schema.ts` starts the workers as `exporter.cjs`, `importer.cjs` and `copier.cjs`.
- `ipc-handlers/tables.ts` and `libs/dataImport/fileImport.ts` read a file for a binary cell through `misc/readPicked`, which only opens files chosen in a dialog.
- `libs/db/core/connectionParams.ts` and `libs/db/engines/postgresql/PostgreSQLConnections.ts` report `hwork` as the application name. The first one also checks the certificate name: against the real server when hwork's SSH tunnel is in the middle (not on MySQL and MariaDB, whose driver takes the name from the address), and on direct MySQL and MariaDB connections.

`electron/databases/engine/shims.ts` replaces the Electron imports. `scripts/build-engine.mjs` bundles everything into `electron/databases/engine/dist`.

`src/common` is also imported by the hwork interface as `common/...`. Its files start with `// @ts-nocheck` because hwork checks types more strictly, and `src/tsconfig.json` lets Vite drop their type imports.
