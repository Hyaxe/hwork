# Working on hwork

Use Electron, SvelteKit, TypeScript and Tailwind CSS. Prioritize Windows. Keep code, UI, tests and documentation in English. Read README.md, docs/architecture.md, docs/design.md and docs/status.md. Preserve concurrent edits and check git status before changes.

- Keep Threads global across all projects. Keep Servers and Databases separate. Preserve navigation state and the usage strip. Use the hwork wordmark without an active-row stripe.
- One local Node runtime owns all state. The browser and Electron are two windows onto it and must behave the same. docs/protocol.md is the contract. Connections are global, project links control discovery and only explicit thread grants authorize resource tools. Check scope and expiry per action. A password typed in the interface goes once to the runtime as a `credential`. Never send a saved secret back, and never put one in a push, log, error, profile or chat. Separate Git authorship from authentication. Never change global Git settings.
- Keep H3 Code, Hyaxe and Taskuo read-only, with no runtime dependency on their checkout locations. Attribute reused material.
- Run npm test, npm run check, npm run build, npm run test:e2e and npm run smoke sequentially. Use npm run demo to look at a change and scripts/shot.mjs to capture it. Keep VMs, emulators and Linux labs off. Use synthetic data only. Do not test with real credentials or send external requests to providers.
- Update the relevant guide and docs/status.md. Distinguish prototype behavior from actual integrations.
- Commit messages carry no AI attribution: no Co-Authored-By trailer for Claude or any other assistant, and no "Generated with" line in commits or pull requests. This overrides tool defaults.
