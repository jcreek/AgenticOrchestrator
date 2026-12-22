# Architecture

Agentic Orchestrator is one Windows process with a WebView2 window. The Rust backend owns every terminal, file, git and worktree operation. The web front end only draws the UI and calls the backend through Tauri commands. Nothing listens on a network port.

```mermaid
flowchart LR
  subgraph Window["WebView2 window (app/src)"]
    Shell["App shell: tabs, overview, dialogs, toasts"]
    Term["xterm.js terminals"]
    Ide["IDE pane: changes, files, Monaco"]
  end
  subgraph Adapter["Tauri adapter (app/src-tauri)"]
    Cmd["Commands and events"]
    Poll["Status poller"]
  end
  subgraph Core["orchestrator-core (crates/core)"]
    T["terminal"]
    S["status"]
    U["usage"]
    F["files"]
    G["git"]
    W["worktrees"]
    St["state"]
  end
  Shell -- commands --> Cmd
  Ide -- commands --> Cmd
  Term -- "write, resize" --> Cmd
  Cmd -- "raw bytes over a Channel" --> Term
  Cmd -- "status-changed, terminal-exited" --> Shell
  Cmd --> Core
  Poll --> S
  T --> ConPTY["ConPTY: claude, pwsh"]
  G --> GitCli["git CLI"]
  W --> GitCli
  Poll --> ClaudeCli["claude agents --json"]
  U --> UsageCli["claude, codex, hermes usage queries"]
  St --> Json["state.json"]
```

## Layers

| Layer | Folder | Holds | Rule |
|---|---|---|---|
| Core | `crates/core` | All logic, with tests. No Tauri dependency. | New behaviour goes here first. |
| Adapter | `app/src-tauri` | Tauri commands, events, the status poller, window setup. | Argument conversion and wiring only. |
| Front end | `app/src` | React UI. `bindings.ts` is generated from the adapter. | Never hand-write IPC types. |

## Terminals

- Each terminal uses `portable-pty`: ConPTY plus a Job object on Windows, a PTY plus an owned session and process groups on Unix. Killing, removing or dropping a terminal cleans up the groups in its session, including shell job-control groups. Unix descendants that create a new session can escape this cleanup. Explicit kills preserve the application’s killed exit code independently of OS signal exit status.
- Sessions live in the backend, not the page. Output goes into a 2 MB scrollback buffer and to the attached sink. Attaching replays the scrollback, then streams live, so a tab switch or a webview reload never loses a terminal.
- Output reaches xterm.js as raw bytes over a Tauri `Channel`. The first chunk after idle is sent at once; later output is batched for up to 8 ms or 64 KB.
- Terminals start with the app's environment minus variables that belong to a parent terminal, Claude Code or Codex session (for example `NO_COLOR`, `WT_SESSION`, `CLAUDECODE`, `CODEX_SANDBOX`), plus `TERM` and `COLORTERM`.
- A workspace has at most one agent terminal and any number of shells. Each workspace stores its agent (`Workspace.agent`, Claude Code for state saved before agents existed). The default for new sessions is a setting, and the agent can be switched only while nothing is running. `crates/core/src/agent.rs` builds each command line as an argument array:

| Agent | Start fresh | Resume |
|---|---|---|
| Claude Code | `claude --session-id <uuid> [extra] [-- <prompt>]` | `claude --resume <uuid>` (saved in `claudeSessionId`) |
| Codex | `codex [extra] [-- <prompt>]` | `codex [extra] resume --last`: the latest Codex session in the working folder. Offered once a Codex session has done work here (`continuable`). "Pick a session…" runs `codex [extra] resume`, Codex's own picker of the sessions started in the working folder; it is always offered. Hermes gets no picker: `hermes sessions browse` lists every project's sessions. |
| Hermes | `hermes chat --continue agentic-orchestrator-<uuid> --create-if-missing [extra] [--query=<prompt>]` | `hermes chat --continue agentic-orchestrator-<uuid> --no-restore-cwd` (saved in `hermesSessionId`) |

  Hermes's own `--continue` with no name picks its most recent session anywhere, so the app never uses it. Instead it names each Hermes session. Hermes records a title given with `--create-if-missing` as user-set, so auto-titling never replaces it. `--query` on a terminal seeds the interactive session with its first turn. Hermes does not run natively on Windows. If an agent's program resolves to a Windows batch file (an npm `.cmd` shim), New Session refuses a starting prompt that the batch file could not take safely.

- Files dropped on a terminal are typed as paths quoted for its shell (`dropped.rs`). A name with control characters is refused, since a line break would press Enter.
- Links open in the default browser on Ctrl/Cmd+click only, and only `http` and `https` addresses: the front end checks (`links.ts`) and the opener permission allows nothing else.

## Status

Claude Code reports its own status. Codex and Hermes report theirs through the terminal; see "Status from the terminal" below.

The poller runs `claude agents --json` (only while a Claude Code terminal is running), matches each entry to a workspace by the session id the app assigned, and feeds the result through a small state machine in `status.rs`. The front end receives one `status-changed` event when anything changes.

| Reported by Claude Code | Shown as |
|---|---|
| `busy` | Working |
| `waiting` for a permission prompt | Needs permission |
| `waiting` for anything else | Waiting for input |
| `idle` after working, tab not in view | Finished |
| `idle` | Idle |
| process running, not listed yet | Starting, then "Check terminal" (usually the folder trust prompt) |
| process exited | Exited, or Crashed for a non-zero exit code |

Claude Code can list a running session under a new id (seen when a session became `kind: "background"`). When no entry has the workspace's id, the poller uses the only entry in the workspace's folder that no other workspace claims. With none, or more than one, the session keeps its last status.

If the query fails, running sessions keep their last status and the UI marks status as unknown.

### Status from the terminal

Codex and Hermes send OSC 7501 reports (`ESC ] 7501 ; state=…:kind=…:id=… ST`) by default. `program_status.rs` reads them at the PTY reader, across split reads, and keeps only the state; message text is ignored and never logged. A report can name a record, such as Codex's startup trust dialog. A record that is waiting for the user wins; otherwise the program's own record decides.

| Reported | Shown as |
|---|---|
| `working` | Working |
| `blocked`, `kind=permission` | Needs permission |
| `blocked`, any other kind | Waiting for input |
| `idle`, `done`, `error` | Finished, or Idle once viewed |

Checked on 2026-12-22: Codex 0.179.0 live for its trust prompt, working and error, and in its source for approvals; Hermes 1.0.7 in its source only.

With no report (an older version, reports turned off, or a pseudo console that drops them) the tab follows output instead. The terminal records three times, all taken at the PTY reader:
- when the program last wrote output (replaying scrollback to a new listener does not count)
- when the current run of output began
- when the terminal was last typed into or resized

`status::activity_status` maps these onto the same states:

| Terminal output | Shown as |
|---|---|
| a run of output lasting 1 s or more, beyond 500 ms after a keystroke or resize | Working |
| a short burst (startup banner, redraw) or output within 500 ms of a keystroke or resize | no change |
| no output for 3 s, after working, tab not in view | Finished |
| no output for 3 s | Idle |
| process exited | Exited, or Crashed for a non-zero exit code |

Without reports, tabs never show Needs permission or Waiting for input: an approval prompt looks like a finished turn.

## Plan usage

`agent_usage` asks one agent for its plan limits by running its CLI. The front end (`useUsage.ts`) asks all of them at launch, every five minutes while the page is visible, once when a limit resets, and on Refresh; `usagePoller.ts` holds those rules. The app never reads an agent's credentials or calls its provider.

| Agent | Query | Notes |
|---|---|---|
| Claude Code | `claude -p /usage --output-format json --no-session-persistence --safe-mode --setting-sources user --tools ""` | A local command: no model turn and no cost. If a reply reports a model turn, automatic checks of Claude Code stop until the app restarts. That it works with `-p` is undocumented, and the limits are lines of prose in `result`. |
| Codex | `codex -c features.plugins=false app-server`, then `account/rateLimits/read` as JSON lines on stdin | Marked experimental by Codex. Plugins are off because their downloads can outlive the query. stdin stays open until the reply, which arrives among notifications. |
| Hermes | `hermes usage --json` | Limits of the configured provider. `--provider` and `--profile` are copied from the user's extra arguments; nothing else is, as those can hold an API key. Exits 1, with the reason on stderr, when there are none. |

The queries run in `usage-check`, an empty folder beside the state file. Claude Code obeys the settings of the folder it runs in, even in safe mode, and those can name commands to run. A shared folder such as the system's temporary one would let another user plant them, so there is no fallback: if the folder cannot be created, usage is unavailable.

`usage.rs` reports anything it does not recognise as unavailable, never as a guessed figure. After a failed refresh the UI keeps the last figures for up to 30 minutes, marked with their age. Limits past their reset are not shown as figures; Claude Code gives its reset times only as text, so its limits stay until the next refresh. Changing an agent's extra arguments discards every figure, including replies still on their way. `cli.rs` runs these queries and `claude agents --json`: it enforces a timeout and ends everything the tool started.

The formats were last checked on 2026-12-22 with Claude Code 2.1.355, Codex 0.179.0 and Hermes 1.0.7.

## Files and git

- Every file path from the UI is a workspace id plus a relative path. Core resolves it, follows links, and refuses anything outside the workspace folder or inside `.git`.
- Saves carry the version token from the last read. If the file changed on disk, the save is refused and the UI asks the user what to do.
- `search.rs` lists files for the palette and searches their text. It respects `.gitignore`, skips `.git` and does not follow links, so it cannot leave the workspace. The front end ranks the files (`palette.ts`). A newer search in a workspace stops the one before it.
- Git runs through the git CLI with argument arrays, never a shell string. User-supplied paths and refs are passed so they cannot be read as options.
- Worktrees are created beside the repo in `<repo>.worktrees\<branch>`. Removal is offered only for worktrees the app created. It lists what would be lost, removes only if that list is unchanged when the user confirms, never deletes a branch, and refuses worktrees that contain submodules or another worktree.

## Previews

- `read_image` (`files.rs`) returns PNG, JPEG, GIF, WebP and SVG files as `data:` URLs through the same path checks as text. They are only used in `<img>`, where an SVG cannot run scripts or load anything.
- Markdown is rendered with `marked` and sanitised with DOMPurify (`MarkdownPreview.tsx`). Scripts, styles, forms, frames and event handlers are removed. Remote images are never requested; the content security policy blocks them as well.
- Clicks on links never navigate the app's window. `linkTarget` (`preview.ts`) allows web addresses, headings and files in the workspace.

## Review notes

Notes live in the front end until sent (`reviewNotes.ts`, `useReviewNotes.ts`). `send_review_notes` turns them into one prompt (`review.rs`) and pastes it into the agent's terminal without a final Enter. Three things keep that safe:

- It is refused while the agent is starting, stopped or waiting for an answer, using the agent's own latest report where there is one.
- It is refused unless the program has turned on bracketed paste, as each line break would otherwise submit.
- Control characters other than tab and line breaks are dropped, so quoted code cannot end the paste and act as keystrokes.

## State

`%LOCALAPPDATA%\AgenticOrchestrator\state.json` holds the workspace list, each workspace's Claude session id and the settings. It is written atomically. If it cannot be read at startup, the app says so and refuses to save, so the file is never overwritten by defaults.

## Security model

- No network listener. The front end can reach the backend only through the commands granted in `app/src-tauri/capabilities/default.json`.
- A strict content security policy: scripts and styles from the app only, no remote origins.
- The front end is treated as untrusted input by the backend: it names workspaces by id, and core validates every path, branch name and argument.
- Logs and notifications carry metadata only, never terminal output, file content or prompts.
