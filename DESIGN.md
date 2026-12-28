# AgentForge design language

AgentForge is a desktop workbench for directing coding agents: reading what they wrote,
deciding, and steering. It should feel like a native macOS tool — quiet, dense where you
scan, roomy where you read. Every renderer component follows this file. `npm run check` runs
`scripts/check-design.ts`, which enforces the mechanical rules (marked **[checked]**); the
rest is on review.

## Principles

1. **Native, not themed-web.** The system font, the system's light/dark preference, sentence
   case. Nothing that announces itself: no grain, gradients, glows or decorative uppercase.
2. **Scan dense, read roomy.** Lists, the sidebar and toolbars are tight. Chat and documents,
   where most time is spent, get larger type and longer line-heights.
3. **Colour carries meaning.** Neutrals do the layout; the accent marks interactivity and
   selection; status colours mark state. Nothing is coloured for decoration.
4. **Mono means code.** Monospace is for things you would copy into a terminal or an editor,
   never for UI chrome.
5. **One way to do a thing.** Use the shared classes and components below before writing new
   styles. A new pattern belongs here first.

## Themes **[checked]**

A theme is a set of values for every token below, in a light and a dark variant. The user
picks a **theme** and an **appearance** (System, Light, Dark) in Settings → Appearance;
System follows macOS. Components never branch on either: no `dark:` variant, no hex, no
Tailwind palette colour — only role tokens, so every theme works without touching a
component.

Shipped themes:

| Theme                 | Neutrals                | Accent          | Running |
| --------------------- | ----------------------- | --------------- | ------- |
| **Classic** (default) | neutral black and white | blue            | violet  |
| **Forge**             | warm grey               | cyan / teal     | violet  |
| **Indigo**            | cool graphite           | indigo          | magenta |
| **Mono**              | neutral grey            | the text colour | blue    |

A new theme must:

- define every token in both appearances;
- keep `running` at least 60° of hue from `accent`, and both at least 30° from the
  `success`/`danger`/`attention` hues (an accent without a hue, as in Mono, is exempt);
- meet contrast on every resting surface (`sidebar`, `canvas`, `raised`, `overlay`): `fg`
  ≥ 7:1, `fg-muted`, `accent` and every status colour ≥ 4.5:1, `fg-faint` ≥ 3:1 (meta only,
  never the sole carrier of information), and `on-accent` on `accent` ≥ 4.5:1;
- supply the matching terminal ANSI palette and diff highlighter theme.

Themes live in `packages/ui/src/theme/themes.ts`, the single source for CSS variables, the
xterm palette and the diff theme. The choice is a renderer preference (localStorage), applied
to `<html>` before the first paint so nothing flashes.

## Tokens **[checked]**

Utilities are generated from the role names: `bg-canvas`, `text-fg-muted`, `border-line`,
`bg-running-soft`.

**Surfaces**, lowest to highest. In dark appearances each step is lighter; in light ones the
sidebar is the tinted step and content is near-white.

| Token      | Use                                                                        |
| ---------- | -------------------------------------------------------------------------- |
| `sidebar`  | The project sidebar and docked panels (diff, shell, tasks, metadata)       |
| `canvas`   | The content pane: chat, documents, overviews, settings                     |
| `raised`   | Things on the canvas: inputs, code blocks, cards                           |
| `overlay`  | Popovers, menus, dialogs, toasts, the composer                             |
| `hover`    | Row and ghost-button hover (a translucent `fg` wash; works on any surface) |
| `selected` | The selected option in content (`accent` wash); navigation uses `bg-fg/10` |

**Lines**: `line` (hairlines between regions, row dividers), `line-strong` (input and
button borders, hovered hairlines).

**Text**: `fg-strong` (titles, unread), `fg` (body), `fg-muted` (secondary: descriptions,
labels), `fg-faint` (meta: timestamps, counts, placeholders), `on-accent` (on an `accent`
fill).

**Accent**: `accent` (primary fill, links, focus, active tab), `accent-hover`,
`accent-soft` (tinted background).

**Status**, each with a `-soft` background tint:

| Token       | Means                                               |
| ----------- | --------------------------------------------------- |
| `running`   | An agent is working                                 |
| `attention` | Waiting on you: a permission, a decision, plan mode |
| `success`   | Done, merged, additions                             |
| `danger`    | Error, destructive, deletions                       |

Idle is not a colour: it is `fg-faint`.

Opacity modifiers on tokens (`bg-accent/10`) are fine for one-off tints; prefer the `-soft`
tokens when one exists.

## Type

- **Faces** **[checked]**: the system UI font (`font-sans`, SF Pro on macOS) for everything,
  and the system monospace (`font-mono`, SF Mono) for code. Nothing is bundled.
- **Mono is for**: file paths, branch names, commit SHAs, inline code and code blocks, diffs,
  tool-call targets and payloads, the shell, model ids. Not for labels, buttons, titles,
  counts or agent names.
- **Scale** **[checked]**. Each size carries a line-height on the 4px grid; override with
  `leading-<n>`, never `leading-snug` etc.

  | Class       | Size / line | Use                                                    |
  | ----------- | ----------- | ------------------------------------------------------ |
  | `text-xs`   | 11 / 16     | Meta: timestamps, counts, tags, keyboard hints         |
  | `text-sm`   | 13 / 20     | **UI default**: rows, sidebar, buttons, inputs, labels |
  | `text-base` | 14 / 24     | Chat, documents, plan bodies and pane titles           |
  | `text-lg`   | 16 / 24     | Page headings and new conversation prompts             |
  | `text-xl`   | 20 / 28     | Document `h1` only                                     |

  Code inside prose is `text-sm` mono; tool-call rows and diffs are `text-xs` mono. Nothing
  smaller than 11px; nothing larger than `text-xl`; no `text-[Npx]`.

- **Weight** **[checked]**: `font-normal`, `font-medium` (emphasis: unread, active, labels,
  buttons), `font-semibold` (titles and headings). No `font-bold` and above outside
  markdown `strong`.
- **Case** **[checked]**: sentence case everywhere — buttons, tabs, labels, status words,
  headings. No `uppercase`, no `tracking-*`.
- **Copy**: terse. Buttons are verbs ("New thread", "Pull", "Rebase"). Progress uses the
  ellipsis character ("Pulling…"). Errors say what failed and why, in one line.

## The unit **[checked]**

**1 unit = 0.25rem = 4px**, defined once as `--spacing` in `packages/ui/src/index.css`. Tailwind's
numeric utilities count units (`p-3` is 3 units, 12px). Every dimension is a whole number of
units:

| Dimension                    | In units                              |
| ---------------------------- | ------------------------------------- |
| Padding, margin, gap, insets | any whole number (`p-3`, `gap-2`)     |
| Width, height, size          | any whole number (`h-8`, `max-w-180`) |
| Line-height                  | 4, 5, 6, 7 (16, 20, 24, 28px)         |
| Radius                       | 1 (`rounded`), 2 (`rounded-lg`)       |
| Icon size                    | 3 (12px), 4 (16px), 5+ (empty states) |
| Shadow offset and blur       | whole units (`0 8px 24px`)            |

Fractional utilities (`p-1.5`) and off-unit arbitrary values (`w-[110px]`) are rejected.

Two things sit outside the unit:

- **Lines**: 1px hairlines, and 2px focus rings and accent edges. A 2px edge that would push
  content off the unit is drawn with the inset-shadow utility `edge-b-accent`.
- **Font sizes** (11, 13, 14, 16, 20px). Type steps are perceptual: whole units would force
  12 → 16 → 20, a 33% jump between UI and reading text. Each size's line-height is still a
  whole number of units, so text rows land on the unit.

## Density **[checked]**

| Element                                        | Height        |
| ---------------------------------------------- | ------------- |
| Window drag area and pane bar                  | `h-12` (48px) |
| List row, tab, toolbar                         | `h-8` (32px)  |
| Project and nested navigation rows             | `h-9` (36px)  |
| Tool call                                      | `h-7` (28px)  |
| Button                                         | `h-7` (28px)  |
| Compact button or select (in a toolbar or row) | `h-6` (24px)  |
| Text input, select                             | `h-8` (32px)  |
| Tag, badge                                     | `h-5` (20px)  |

Reading surfaces:

- Chat and documents cap their measure at 720px. The conversation and composer share
  `.chat-measure`, centred in the pane and offset only enough to clear pinned metadata.
- Chat blocks (prompts, replies, tool-call runs) are separated by `gap-5`, paragraphs inside a reply by `my-2`.
- Horizontal pane padding is `px-4`. Navigation rows run edge to edge across
  the sidebar, with their content on the same `px-4`.

## Shape and depth **[checked]**

- **Radius**: `rounded` (4px) on controls: buttons, inputs, selects, tags, the
  prompt bubble and code blocks. `rounded-lg` (8px) on floating layers: popovers,
  menus, dialogs, toasts, the composer (`glass`) and the floating metadata. `rounded-full` only for status
  dots and avatars. Navigation rows, bars, panes and splits stay square.
- **Scrollbars** are the platform's own, never restyled: a `::-webkit-scrollbar` rule turns
  macOS overlay scrollbars into classic ones that take width. `color-scheme` themes them.
- **Depth** comes from surface steps and hairlines. The only shadow is `shadow-overlay`, on
  floating layers.
- **Glass**: a floating layer that content scrolls beneath (the composer in every chat,
  and the bars on Home and a project overview) is `glass`: a translucent `overlay` with a backdrop
  blur and `shadow-overlay`. Popovers and dialogs stay opaque.
- **Motion**: 100–150ms ease-out for hover and open/close; 250ms for drawers. Running dots
  pulse. Nothing else animates.

## Icons **[checked]**

lucide-react (brand marks from `@icons-pack/react-simple-icons`). `size={16}` in UI rows and
buttons, `size={12}` inside tags and meta text, `size={20}`+ only for empty states (whole
units, see The unit). Icons take the text colour of their context (usually `fg-muted`).

One icon means one thing, everywhere:

| Concept                       | Icon                                 |
| ----------------------------- | ------------------------------------ |
| Project / checkout            | `FolderGit2`                         |
| Home                          | `House`                              |
| Initiative / coordinator      | `Target`                             |
| New thread                    | `MessageSquarePlus`                  |
| Agent                         | `Bot`                                |
| Shell                         | `Terminal`                           |
| Diff / changes                | `FileDiff`                           |
| Tasks                         | `ListChecks`                         |
| Plan mode                     | `ClipboardList`                      |
| Archive / restore             | `Archive` / `ArchiveRestore`         |
| Written by an agent           | `Sparkles`                           |
| Settle / snooze / pin         | `CircleCheck` / `AlarmClock` / `Pin` |
| Restart the agent             | `RotateCcw`                          |
| Busy (in place of the action) | `LoaderCircle`, spinning             |

Tooltips and accessible names are sentences ("Open the diff in the right split"). Show
agents by name (`lib/agentNames.ts`), never by id.

The mark is an anvil whose horn is a prompt, with a hot ingot on it. In the app it is
`layout/AppMark`, whose ingot takes the fleet's state: `attention` when something waits on
you, `running` while agents work, `fg-faint` at rest. The app icon is `build/icon.svg` (the
mark on a dark tile, its ingot always orange), rendered to `build/icon.png`:
`rsvg-convert -w 1024 -h 1024 build/icon.svg -o build/icon.png`.

## Layout

- The window has a shared `AppSidebar` and one content pane. Add navigation areas as
  sibling `SidebarSection` components. Each owns its content and actions. Search, history,
  the drag region, sidebar visibility and the footer belong to the window. Start at 256px,
  keep width changes in 4px steps and leave 640px for the workspace when docked.
- Navigation and thread panels split the workspace by default. Below 1080px (256px
  for navigation and 824px for chat with metadata), both sides always open as overlays.
  Restore the user's preferences when the window widens. Keep the two independent pin
  controls in **Settings → Appearance → Sidebars**. Settings shares the navigation
  width and pin preference. The footer and panel tab bars have no sidebar pin actions.
- Show one temporary sidebar at a time. Keep the reading column fixed underneath it.
  Use the sidebar surface, a hairline and `shadow-overlay`. Keep the rest of the window
  interactive. Dismiss on Escape, an outside press or choosing a destination. An open
  menu, search query or inline editor handles Escape first.
- Every page that brings its own navigation, Settings included, uses the same parts:
  `SidebarFrame` (title bar, surface and one shared width), `SidebarSection` and
  `SidebarItem`, beside a pane topped by `PaneBar`. A page title is a `PaneHeading`, a
  page-wide control sits in `PaneActions`, and page columns are `max-w-180`.
- Compose sections in `sidebarSections` in `App.tsx`. Pass the shared query to each section.
  Give each section a stable ID for saved disclosure and pass its current destination when
  active. Use `SidebarItem` for destinations so arrow keys, Enter and scroll into view work
  across sections. Load shared data independently of whether a section is visible.
- Keep the sidebar toggle and Settings back button stationary while the sidebar opens
  and closes. Leave their full hit areas clear of the content pane's drag region. On
  macOS a draggable surface behind a button can intercept its clicks even when the
  button paints on top. Fade in the sidebar surface beneath the title bar.
- The title bar holds the sidebar toggle beside the traffic lights, where it stays when the
  sidebar folds, then `AppBrand` (the mark and the name). Below it are the `FleetRow` (counts of threads waiting, running
  and failed as status dots, none when zero), one find field with the filter inside it, and
  the projects. Back, Forward and the other window commands live in the application menu
  (`menu.ts`, `AppCommand`) with their shortcuts: do not add buttons for them.
  Back and Forward also take the mouse's side buttons and a two-finger swipe
  (`useHistoryGestures`), unless the content under it scrolls sideways.
- Projects expand independently. A project monogram identifies the same project in the
  sidebar and pane title. Its name opens its overview. Its chevron changes disclosure only.
  Threads and artifacts sit beneath it. Use a neutral `bg-fg/10` wash for the current row
  and reserve status dots for changes that need attention or indicate activity. When two
  artifacts share a name, use a 48px row with the publisher on a second line.
- A row shows at most three buttons, on hover or keyboard focus only. A thread row swaps its
  age for Pin, Settle and More; a project row has its actions, New thread and disclosure.
  A new thread belongs to a project, so there is no global button: New thread stays visible on
  the current project, and the find field ends its results with starting a thread from what was
  typed.
  More and right-click open the same commands as the thread's action menu (`thread/ThreadCommands`). Pinned threads come first.
  Snoozed and settled threads leave the list, the queue and the counts for a folded group
  (`SidebarFold`) until the snooze ends or something happens on them.
- Searching reveals matches inside folded groups without changing saved disclosure choices.
  Activation reveals the destination. Keep navigation history separate from dock state.
- The content pane shows Home, a project overview, a file, a document, a thread, the
  new-thread form or settings.
- **Home** is the fleet view. One `max-w-180` column: a headline saying how much is waiting
  on you ("Nothing needs you" / "3 waiting on you", `text-xl`, the one place outside a
  document `h1` that uses it) with count tags (running, failed, your tasks, done today;
  zero counts are left out), then the composer (`NewThreadForm`), then the work queue
  (`WorkQueue`): Waiting on you (only what an agent raised through a tool: a coordinator's
  decision or a worker's blocked report, never a turn's final reply; three, then "Show
  all"), Your tasks (to-dos agents handed you), In progress, Updates (finished turns and
  failures, unread in `fg-strong`). Every row is a status mark, the title, a meta line (state ·
  project · agent, `text-xs`), the age and a chevron. The first decision opens in place;
  its options are one bordered stack of full-width rows (label, then description) and take
  number keys; `c` focuses the composer. With no threads the composer is
  centred and is the page. Home never shows one initiative's chat or milestones; opening
  an initiative goes to its project overview.
- **Project overview** is Home scoped to the project until it has an initiative. Then the
  queue, milestones and activity are on the left and the coordinator chat on the right.
- Each pane owns its top edge with `PaneBar` → `PaneTitle` + `PaneActions`. It is the window
  drag region; there is no window-wide header. The sidebar's top edge is `.app-titlebar`
  (clears the traffic lights).
- The thread view's chat is its main pane. Side panels (subagents, artifacts, diff, shell,
  tasks, initiative) use `ThreadDock` on the right or below the chat. The right sidebar can
  float or be pinned beside the conversation. The bottom split stays docked. Preserve the
  active tab, its content and live shells when hiding, pinning or moving panels.
- A thread's facts and git actions (checkout, agent, branch, changes, commit, rebase,
  restart) live in its **metadata panel** (`ThreadMetadata`). The `raised` panel floats at
  the top right with 16px clearance from the conversation. The chat scrollbar stays at the
  far edge. Only show the machine when multiple machines are connected. The header toggle
  remembers visibility in wide panes. Narrow panes use the same controls in a temporary
  popover. The thread view has no second bar.

## Empty states

- **A section with nothing in it is left out**, heading included. Absence says "nothing needs
  you"; a sentence saying so is noise.
- **A pane or panel with nothing in it** uses `ui/EmptyState`: a title naming what is
  missing, a hint saying what puts something there, and at most one action — none if a
  control already on screen does it. No illustrations or icons.
- **A filtered list with no matches** says so, and is not worded as if there were no items.
- **Loading is not empty**: nothing is drawn as empty until the data has arrived.
- **First run** (`Welcome`) lists what AgentForge needs (an agent, a repository), shows which
  are in place, and makes the next step the primary button.

## Chat

- One timeline ordered by `seq`: your prompts, agent replies and tool calls interleave
  exactly as they happened. Keep replies at full contrast in `text-base`. Right-align
  user prompts in a neutral bubble, aligned to the same measure as the composer.
- Tool calls are quiet 28px rows: icon, action in sans ("Create task", not
  `mcp__agentforge__create_task`), what it acted on in mono, and the MCP server when it is
  not AgentForge's. A failure is `danger` with its error underneath. Input and output open
  on click. Fold a completed series of successful calls above the final reply. Keep
  in-progress calls, failures and incoming messages visible.
- A prompt from another thread is collapsed to one line naming the sender, never shown as
  "You"; it expands to the message without its delivery framing.
- While a turn runs, Send becomes Steer when the agent supports `_session/steering` (the
  message joins the turn), else Queue.

## Components and classes

Use these; do not restyle them inline.

| Need               | Use                                                                                     |
| ------------------ | --------------------------------------------------------------------------------------- |
| Primary action     | `btn-primary` (accent fill; one per pane)                                               |
| Secondary action   | `btn-secondary` (`raised` with a `line-strong` border)                                  |
| Quiet action       | `btn-ghost` (no border; `hover` wash)                                                   |
| Destructive action | `btn-danger`, with a confirm step                                                       |
| Icon-only action   | `layout/IconButton` (`label` is its tooltip; `active` for toggles)                      |
| Text input         | `field` (single-line: 32px)                                                             |
| Choice from a list | `ui/Select` (`compact` for 24px) **[checked]**: never a native `<select>`               |
| Floating layer     | `ui/Popover` (portaled, anchored, flips, closes on Escape/outside press)                |
| Action menu        | `ui/ActionMenu` with buttons and arrow key navigation; `ui/ContextMenu` on right-click  |
| Navigation         | `layout/SidebarFrame`, `layout/SidebarSection`, `layout/SidebarItem`                    |
| Timestamp          | `ui/RelativeTime`: always relative, with the full local date and time on hover          |
| Agent settings     | `thread/AgentPicker` in the composer, from the agent's ACP config options               |
| Section label      | `section-label` (`text-sm font-medium text-fg-muted`)                                   |
| Tag                | `tag` (`h-5 rounded px-2 text-xs`, a `-soft` background with its status colour as text) |
| Thread status      | `threadStatusView(thread)` → `status-dot-*` + label colour                              |
| Pane top edge      | `PaneBar`, `PaneTitle` (with `PaneHeading` for the pane's name), `PaneActions`          |
| Empty pane         | `ui/EmptyState` (see Empty states)                                                      |
| Milestones         | `overview/MilestoneList` (in progress, to do, done folded); never a kanban board        |
| Project tag        | `projects/ProjectTag`                                                                   |
| Markdown           | `Markdown` (`chat` or `document` density)                                               |
| Tool-call icon     | `lib/ToolCallIcon` (by tool name, then ACP kind; one icon per tool)                     |
| Tool call in chat  | `thread/ToolCallItem` (one 28px row); repeats fold into `ToolCallGroup`                 |

Buttons:

- Use text buttons for starting threads, steering, queuing and actions that change a
  checkout. The composer uses labelled icons for Send and Stop.
- Icon buttons for frequent, reversible or navigational actions whose icon is unambiguous:
  panel toggles, archive, restart, pull, terminal, settings, back.
- One control per action on a screen. If the pane bar already offers it, an empty state or
  row doesn't repeat it.

Interaction states:

- Hover: rows and ghost buttons get `bg-hover`; primary buttons go `bg-accent-hover`.
- Mark the current sidebar row with `bg-fg/10 text-fg-strong`, other list selections with
  `bg-selected text-fg-strong` and active tabs with `text-fg-strong` plus `edge-b-accent`.
- Focus: keyboard focus is a 2px `accent` outline offset by 1px, following the element's
  radius. Inputs additionally take `border-accent`.
- Disabled: `opacity-40`, no hover.
