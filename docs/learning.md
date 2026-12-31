# Learn mode

Learn mode keeps the person deciding while an agent does the typing. It belongs to one thread and is separate from access, so a thread with full access can use it too. Turn it on with **Learn** in the composer or `/learn`. **Start in Learn mode** in [Settings](settings.md) turns it on for new threads.

It is a habit, not a control. Everything can be skipped, and there are no points or streaks.

## Questions without a favourite

- hwork removes the mark of the recommended option and sentences that recommend, and shuffles the options. Warnings such as "not recommended for production" stay.
- An answer needs one line that says why. **Skip the reason** sends it without one and keeps the decision for the review.
- The model receives its own labels and the reason. Only then does the thread show which option the model had marked.
- Each message also asks the model to raise the choices that matter, to describe options evenly, and to say afterwards what it would have chosen. That part depends on the model. A preference written in other words can still show.
- It works where the provider asks through its question tool, which hwork receives from Claude and Codex. Other providers ask in plain text, where nothing is removed.

## Tutor

**Teach me** on a question opens the tutor in the side panel while the question waits. It is one thread per chat with Plan access: it reads the project, sees the last two messages of the chat and explains what each option costs. It is told not to say which one to pick. It has no row in the thread list, sends no report to the chat and cannot start subagents.

## Quiz before a commit

Committing from [Changes](git.md) in a thread with Learn mode asks up to three questions about that diff.

- An examiner writes them and grades the answers. It is a separate session with Plan access and no hwork tools, so it is not the agent that wrote the change.
- It is told to ask only about architecture, security, data, concurrency, errors and behavior that is easy to miss. With nothing to ask, the commit goes on.
- Expected answers stay in the runtime until an answer is graded.
- A wrong answer shows what was missed, with **Explain it to me**, **Answer again** and **Commit anyway**. **Skip, I'm in a hurry** commits at once.
- The same diff is not asked about twice. If the quiz cannot be written, the commit is still possible.
- The diff goes to the provider of the thread, up to 60,000 characters. Lock files, documents, images and files that usually hold secrets, such as `.env` and keys, are left out. A secret inside another file is not detected.

Commits made by an agent or in a terminal are not asked about.

## Review

Wrong and skipped answers come back after 1, 3, 7, 16 and 35 days. **To review** appears in the status bar when something is due, with up to five at a time. Say it in your own words, show the answer and choose **I knew it** or **Not yet**. Nothing is sent to a model unless you ask for an explanation.

## Limits

The tutor and the quiz are real provider turns and use its limits. Chats beside a server, subagents and tutors have no Learn mode. Questions, answers and reasons are plain text in `workspace.sqlite`.

## Implementation

`electron/learning.cjs` owns the state. It changes questions through `policy` in `electron/providers/timeline.cjs`, which also keeps the examiner's chat from every window. `tests/learning.test.mjs` covers it with synthetic providers, and the browser test drives it in the demo. Send a message with the word **question** there.
