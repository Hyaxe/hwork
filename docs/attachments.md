# Image attachments

Attach a local PNG, JPEG, WebP or GIF, or paste an image into the prompt. Up to four images are accepted per message, each up to 4 MiB and together up to 8 MiB. Images must fit within 8,192 pixels on each side and 16 million pixels overall. Drafts include a preview for images of up to 1,500,000 bytes. The runtime keeps the original path private and checks format, size, dimensions, file identity and content.

**Send shares the selected images with the chosen provider.** Review screenshots and metadata first. There is no second image dialog. A queued message captures the selected bytes when you send it. Editing a queued message returns its text and restores the attached images to the thread draft.

The workspace stores sent image names and data URLs in the local SQLite profile, including fork copies. Providers can retain their own copies. The portable text archive omits the images. Protect the profile and avoid sending sensitive images.

Temporary paste files are removed when discarded, consumed or closed normally. Crashes can leave temporary files. Tasks and schedules cannot inherit foreground images. Codex receives image URLs, Claude receives base64 content blocks and OpenCode receives ACP image blocks. Model support varies. No driver retries silently without images.

Run `node --test tests/attachments.test.mjs tests/provider-engine.test.mjs` for synthetic checks.

## Attached text

Send to chat in terminals, server files, Files, Changes and Databases adds a card to the message instead of raw text. Click a card to read all of it (rows from a database open as a grid), or remove it before sending. Cards stay in the draft, the queue and **Edit as new**. Nothing is shared before you send.

A card travels inside the prompt, after the typed text, as a fenced block: ```` ```text attached="Terminal output from Orbit Edge" kind=terminal ````. Kinds are terminal, code, query, data and error. Every provider receives it as plain Markdown, and the interface turns it back into a card (`src/lib/chat/snippet.ts`). A card holds up to 40,000 characters. Longer terminal output keeps its end, everything else its start, with a note. It is a copy: later changes to the file or terminal do not reach it.

## Images, video and audio in replies

A reply shows media written as a Markdown image: `![Result](C:/work/result.png)`. Claude and Codex learn this from their system instructions, other agents from the hwork tool server when they use it. PNG, JPEG, GIF, WebP, AVIF, BMP, ICO and SVG appear as pictures, MP4, MOV and WebM as video, MP3, M4A, WAV, OGG and FLAC as audio. Images that Codex generates appear by themselves, and opening a step in which the agent looked at a picture shows that picture.

Click a picture for the large view. Its bar shows the name, the size in pixels and the zoom against the real size, and copies the picture. The arrows and the strip of thumbnails move through the pictures of the message. A click switches between the whole picture and its real size, the wheel, + and - zoom, 0 fits it, 1 shows the real size and Escape closes it. Right click copies the path or link.

Files are read from this computer when the message is shown, so a file that is moved or deleted leaves an "unavailable" note, and one that is overwritten shows its new content the next time. Relative paths start at the thread's folder. Pictures are limited to 50 MiB. Network paths are never opened, because Windows would send your sign-in to that host.

**Web images load directly from their site**, as in H3 Code. That site sees your address and that the message was opened, but no referrer.
