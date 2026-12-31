# Interface design

hwork is a workstation someone keeps open all day next to an editor. It should feel like one calm dark surface where the work is the brightest thing on screen. The reference for ease of use is H3 Code. The reference for servers is MobaXterm and for SQL is Antares, without their clutter.

## Principles

1. **Content is lit, chrome is not.** Text the user wrote or an agent produced uses `foreground`. Labels, icons and metadata use `muted-foreground` or `faint`.
2. **One sheet on a backdrop.** The title bar, the sidebar and the status bar sit on the window's `backdrop`. The current screen is a single rounded `sheet` on top of it. The two tones stay close and the sheet's border separates them. Inside the sheet, panes sit side by side with a 1px `border`. No cards inside cards, no second sheet, and no coloured glow.
3. **Selection is a fill.** Never an edge stripe.
4. **Color means state.** Blue working, amber waiting or production, red failed or destructive, green added or connected. Always next to a word, number or icon. Buttons, focus, selection and checked controls are neutral: `primary` is near white. Table cells are the one exception: there colour tells what kind of value a column holds.
5. **Glass only floats.** `surface-float` is for menus, dialogs, tooltips and toasts. Editors, tables and terminals are opaque.
6. **Every resource looks the same everywhere.** A server or database is its icon, its name and, when it is production, an amber `production` tag.
7. **Say the next step.** Empty and error states name the action that fixes them, with a button for it.

## Tokens

`src/app.css` is the only place with raw colors. Use Tailwind utilities on its tokens: `bg-sidebar`, `bg-background`, `bg-card`, `bg-popover`, `bg-well` (code, terminal, SQL editor), `bg-accent` (hover), `bg-selected`, `text-foreground`, `text-secondary-foreground`, `text-muted-foreground`, `text-faint`, `text-working`, `text-waiting`, `text-positive`, `text-destructive`, `border`.

- There is one theme, Obsidian: near-black neutrals with a slight blue cast (hue 266) and no accent colour. No neutral may lean green. Text, borders and fills all come from the tokens, so a surface never needs its own grey.
- Raised fills catch light. `bg-selected` always carries `--lit`, a hairline that is brighter along its top. Use `shadow-lit` for the same edge on key caps, icon tiles and secondary buttons. Nothing else gets a highlight.
- The interface is set in Geist and code in JetBrains Mono. Both are bundled variable fonts and load from the app itself. Geist stays clear at 12 to 15px.
- Interface text is 13.5px (`text-sm`), metadata 12.5px (`text-xs`), chat 15.5px, code 12.5px. Nothing below 11px. Weights 400, 500 and 600 only, and 350 for code, which looks heavier on dark. Never write a pixel size: derive it from `--ui-size`, `--chat-size` or `--code-size`, because people change them in Appearance. Line heights round to even pixels so text sits in the centre of its control.
- Code never uses ligatures. SQL, paths and shells need every character to be visible.
- Sentence case everywhere. No uppercase labels, no eyebrows, no helper text that repeats the label.
- `font-mono` only for code, SQL, paths, hosts, identifiers and tabular data. Numbers use `tabular`.
- Controls are 28px (`sm`, `icon-sm`) inside toolbars and 32px in forms. Pane headers are 44px. List rows are 30 to 34px, thread rows two lines.
- Spacing steps are 4, 8, 12, 16, 24. Rails use an 8px gutter with 8px row padding, so text starts 16px from the edge in every area.
- Radius: 6 to 7px for controls and rows, 10px for menus, 14px for dialogs, 18px only for the composer.
- Everything that opens, closes, moves or changes state is animated, in both directions. See Motion.

- Table values use `text-value-number`, `-text`, `-choice` (enums and columns with a few repeated states), `-date` and `-data` (JSON, binary and references). NULL is `faint`. `KeyIcon` marks columns: a gold key for the primary key, a blue one for unique, a grey one for other indexes and a link for foreign keys.
- Everything that can be pressed gets `cursor: pointer` from one rule in `src/app.css`, by element and role. Components never set `cursor-default` or `cursor-pointer`.

## Components

Use the local shadcn-svelte kit in `$lib/ui`: `Button` (`default`, `secondary`, `outline`, `ghost`, `destructive`; sizes `default`, `sm`, `xs`, `icon`, `icon-sm`, `icon-xs`), `Input`, `Textarea`, `Select`, `Switch`, `Field`, `Dialog`, `DropdownMenu`, `ContextMenu`, `Popover`, `Tip`, `Tabs`, `Badge`, `Progress`, `Skeleton`, `Spinner`, `Empty`, `Kbd`. Icons come from `@lucide/svelte/icons/*`. No native selects, no browser `alert` or `confirm`. Icon-only buttons need `aria-label` and a `Tip`.

Menus give every entry an icon or none of them. Entries that pick a value, such as a row limit, are the exception. The same action has the same icon in every menu. Shortcuts use `Kbd`, a key cap that turns into plain text inside a menu. Take its text from `preferences.keys(action)`, so it follows a changed key. It shows nothing for an action without one.

Native checkboxes and `details` are styled once in `src/app.css`. Do not restyle them on a screen. List rows show focus as a 1px inset ring, controls as a 2px outer one.

One primary button per view. Rows expose secondary actions on hover and focus, and all of them in a context menu.

## Motion

All durations and the easing curve live in `src/app.css` (`--quick` 120ms, `--base` 170ms, `--panel` 220ms, `--ease`) and in `src/lib/ui/motion.ts` for Svelte. Import transitions from `$lib/ui/motion`, never from `svelte/transition`: the local ones turn themselves off with reduced motion.

| Use                                             | How                                                       |
| ----------------------------------------------- | --------------------------------------------------------- |
| A block that pushes its neighbours, a list row  | `transition:slide`, plus `animate:flip` in keyed lists    |
| A label, a mark or one state replacing another  | `in:fade` for a swap, `transition:fade` when it can leave |
| A message, a banner or an empty state           | `in:rise`                                                 |
| A side panel                                    | `transition:panel`                                        |
| A page or tab that replaces another             | the `arrive` class inside a `{#key}`                      |
| Threads, Servers and Databases, which stay open | the `stage` class with `inert` on the hidden ones         |
| The highlight of tabs, menus and segments       | `{@attach glide(selector)}`                               |

A dialog starts on `data-autofocus`. Without it, a dialog with no fields starts on its first footer button, so put the harmless answer first. `Dialog` plays its exit even when its owner removes it with `{#if}`, so callers do nothing. Long lists skip row motion while filtering and above 300 rows. Data grids, diffs, editors and terminals show their content at once. A terminal reports its size to the shell when a panel stops moving.

## Layout

    ┌ title bar 40: hwork, sidebar button, search ─ □ × ───────┐
    ├ sidebar 292 ─┬ main ─────────────────────────┬ panel 440 ┤
    │ areas        │ 44px header                   │ tabs      │
    │ list         │                               │           │
    ├──────────────┴───────────────────────────────┴───────────┤
    └ status bar 30: settings, provider limits, running work ──┘

The strip and the Usage screen both show what is **left** of a limit, and turn amber at 20% or less. Usage data is drawn in dots, like the sky of an empty thread: `PixelBar.svelte` for shares and limits, `UsageChart.svelte` for time. Both use the fixed grid and dithering of `pixels.ts`, grow once and then stay still. Limits open with one sentence that says what runs out first. Provider colours for charts live in `colorOf` (`src/lib/settings/usage.ts`). A provider has one colour everywhere, and a chart always names its lines. `Tip` takes a `content` snippet when one line is not enough.

The sidebar keeps the wordmark and the three areas fixed and swaps only its list. Each area keeps its tabs, scroll and unsaved text when the user leaves and returns. Threads from every project stay in one list. The status bar is always visible.

`TitleBar.svelte` is the only window drag region (`drag`); its controls are `no-drag`. It stays above Settings too, and looks the same in the browser. Electron draws the window buttons over its right end, where `window-controls` keeps room, so they never touch the sheet. The button strip is transparent and as high as the bar. Panel tabs drop their labels, then keep only icons, as the width shrinks. Everything works from 900 x 620 up.

Empty states use `Empty` everywhere, with the area icon. In a sidebar the action is a small `secondary` button. In the main area it is a small `default` button, with an `outline` one for the alternative.

An empty thread shows `Sky.svelte` behind the composer: dithered clouds, stars and sparkles on a fixed grid of dots, drawn on one canvas at 12 frames a second. It stops while it is hidden or covered and holds still with reduced motion.

## State

`src/lib/app/app.svelte.ts` is the shell store. Useful calls: `app.toast`, `app.error(error)`, `app.insert(text)` to put text in the composer, `app.go(area)`, `app.open(threadId)`, `app.loadResources()`, `app.resources`, `app.now`. Runtime calls go through `call(module, action, payload)` and `listen(handler)` in `$lib/api`. Confirmations raised by the runtime appear in the shell's own dialog, so screens do not ask twice.

One open thread is a `Chat` (`src/lib/chat/chat.svelte.ts`). `app` is the one in Threads and `serverChat` the one beside a server. Components inside a thread call `useChat()` instead of `app` for the thread, its settings and its grants, so both can be open at once. `Conversation.svelte` holds the messages and the composer for both.

## Access to servers and databases

The list of what a chat can use is made for many entries. What already has access comes first with its time left, then servers and databases, connected ones on top. A row is one line and its control stays quiet until something was allowed. Each section shows six rows and a "Show all" button. Above six entries a field finds them by name, address, folder, tag or environment.

Beside a server only that server matters, so its access and terminal sit under the message instead of the project row.

## Threads and attached text

A new thread enters the list with its first character or image and leaves it when emptied. Until the first message is sent, its row says Draft in `text-draft`, where the age goes.

Settled threads live in a dock at the bottom of the sidebar with a scroll of its own. It takes at most half of the height, starts closed and remembers its state. A filter looks inside closed groups.

The large view of a picture covers the title bar with a bar of its own. Close sits at its left end, away from the button that closes the window, and the zoom and copy buttons end before the window buttons.

The prompt keeps the model and the reasoning effort in a narrow pane too. The name of the model is cut first.

Attached text is a card with an icon, a name and its size: compact in the composer, with a short excerpt in a sent message. Attached rows open as a grid with a fixed header and row numbers that scrolls both ways, with long values cut and shown in full on hover. Tables in replies scroll sideways instead of breaking words. Code in messages, commands and approvals uses the colours of `src/lib/code/theme.ts`. Terminal excerpts use the colours of the terminal.

A request sits above the prompt and its answers are always visible. Only its content scrolls, up to 42% of the height of the thread (`--pane`), with the terminal open too. Parameters sent as JSON read as a description, the remaining values and the command. None is left out: what an approval covers has to be readable before agreeing.

In Learn mode a question adds one field for the reason, and picking an option does not send it. The decision stays in the thread as a bordered card. The quiz is a dialog because it answers a click on Commit, and its way out is always in the footer.

The project of a new thread is chosen under the prompt from a searchable list. The current project is marked, arrows and Enter choose, and the menu keeps its height while filtering. Names that start with the text come first. The parent folder appears when two projects share a name or when only the path matches.
