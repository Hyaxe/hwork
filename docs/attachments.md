# Image attachments

Attach a local PNG, JPEG, WebP or GIF, or paste an image into the prompt. Up to four images are accepted per message, each up to 4 MiB and together up to 8 MiB. Images must fit within 8,192 pixels on each side and 16 million pixels overall. Drafts include a preview for images of up to 1,500,000 bytes. The runtime keeps the original path private and checks format, size, dimensions, file identity and content.

**Send shares the selected images with the chosen provider.** Review screenshots and metadata first. There is no second image dialog. A queued message captures the selected bytes when you send it. Editing a queued message returns its text and restores the attached images to the thread draft.

The workspace stores sent image names and data URLs in the local SQLite profile, including fork copies. Providers can retain their own copies. The portable text archive omits the images. Protect the profile and avoid sending sensitive images.

Temporary paste files are removed when discarded, consumed or closed normally. Crashes can leave temporary files. Tasks and schedules cannot inherit foreground images. Codex receives image URLs, Claude receives base64 content blocks and OpenCode receives ACP image blocks. Model support varies. No driver retries silently without images.

Run `node --test tests/attachments.test.mjs tests/provider-engine.test.mjs` for synthetic checks.

## Attached text

Send to chat in terminals, server files, Files, Changes and Databases adds a card to the message instead of raw text. Click a card to read all of it (rows from a database open as a grid), or remove it before sending. Cards stay in the draft, the queue and **Edit as new**. Nothing is shared before you send.

A card travels inside the prompt, after the typed text, as a fenced block: ```` ```text attached="Terminal output from Orbit Edge" kind=terminal ````. Kinds are terminal, code, query, data and error. Every provider receives it as plain Markdown, and the interface turns it back into a card (`src/lib/chat/snippet.ts`). A card holds up to 40,000 characters. Longer terminal output keeps its end, everything else its start, with a note. It is a copy: later changes to the file or terminal do not reach it.
