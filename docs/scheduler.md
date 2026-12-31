# Scheduled tasks

Open the **Scheduled tasks** calendar button and select **New task**. Choose a local thread, enter a prompt of up to 600 characters, select the provider and set a future time within the next year. Review the native confirmation. It identifies the thread, folder, provider, executable, model setting, start time, repeat interval and prompt. Choosing Cancel creates nothing. An empty model ID means the CLI chooses its own configurable default, which can change outside hwork.

The schedule runs only when the Windows desktop is open. No system service or external scheduler is installed. Runs can incur provider charges. Each start creates a separate subagent with read-only CLI settings. It receives the scheduled request and uses the thread's working directory. The workspace may include the standard chart-format hint. No conversation history, provider session, write request or hwork resource grant is copied. The CLI runs with your account, local configuration and file permissions. Read-only flags are not OS isolation. Use trusted projects and executables. The prompt and configuration snapshot are stored locally in plaintext. Never include credentials in prompts.

## Timing and controls

- **Once** runs at most once. Recurring options use elapsed intervals of 1, 24 or 168 hours. The initial date uses local time. Wall-clock hours may shift with daylight saving changes.
- A five-second timer checks due work. Startup skips every elapsed occurrence even if the app just closed. A running desktop skips starts over 15 seconds late and skips a job if its preceding run is still active. The next recurring run remains anchored to the original interval. There is no catch-up burst.
- **Pause schedule** prevents future starts. **Reschedule** requires a fresh native review. To change the prompt, provider, target thread or interval, create a replacement and remove the old schedule. Up to 100 schedules are retained, including inactive entries.
- Choose the thread name to inspect the subagent. Pause and removal leave existing runs intact. Stop an active subagent in the thread inspector. Its result is kept with the thread.
- Archiving a thread or changing a provider profile pauses matching schedules. Changing the folder, executable file identity or model setting also blocks dispatch. A busy workspace can cause a schedule to pause. Check the configuration before rescheduling. The desktop cannot detect account changes made inside the same external CLI profile.

## Maintenance

The dispatcher is in electron/scheduler.cjs. Create one scheduler per workspace database and close it before closing SQLite. The renderer calls the workspace schedule action using list, create, pause, enable or remove. The main process derives launch context and stores only one reviewed task per schedule. The renderer has no direct tick or run-now operation. Pause and configuration changes invalidate outstanding native reviews. The due occurrence is consumed in SQLite before calling the workspace send function. A crash can lose an occurrence but will not replay a reserved one. The stored snapshot checks accidental changes, not malicious changes to the local database or a compromised CLI.

Run `node --test tests/scheduler.test.mjs` with a disposable fixture and injected clock. Coverage includes consent, task isolation, one-time and repeating behavior, shutdown and missed starts, overlapping runs, recurring time advancement, provider changes, binary changes, cancellation, invalid data and approval races. The tests do not launch a provider or use real credentials. Interactive native confirmation and real sleep or time-zone transitions remain unverified.
