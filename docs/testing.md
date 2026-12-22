# Testing

Three layers, from fast and narrow to slow and whole.

| Layer | What it proves | Where | Runs in |
|---|---|---|---|
| Unit tests | One function or module behaves, including edge cases | `#[cfg(test)]` modules in `crates/core/src`, `*.test.ts` in `app/src` | `cargo test --workspace`, `pnpm -C app test` |
| `@core` scenarios | The product's rules, stated in the user's words, hold in the Rust core: git, worktrees, files, state, status, terminals | `features/*.feature`, steps in `crates/core/tests/bdd` | `cargo test --workspace` (about 35 s) |
| `@ui` scenarios | The real app window does what the user expects, end to end, with a stub Claude Code | `features/*.feature`, steps in `app/e2e` | `pnpm -C app test:bdd`, on demand |

Write a rule as a `@core` scenario when the core alone decides it (a save conflict, a removal blocker). Write a `@ui` scenario when it depends on the window: what a tab shows, a dialog, a key press, a reload.

The Rust workspace tests (including `@core`) and frontend unit tests support macOS. The `@ui` harness remains Windows-only because it drives WebView2 over CDP. Linux UI automation remains a later milestone; native macOS smoke validation is tracked below; passing core checks does not establish a fully supported Mac app.

Core fixtures use Unix executable shell scripts and symlinks on macOS/Linux, and Windows commands and junctions on Windows. Process cleanup tests run native process-group/Job-object operations; run them with access to process APIs and filesystem watching. State-path tests inject directory inputs rather than modifying global environment variables.

## Run

```
cargo test --workspace                                # unit tests and @core scenarios
cargo test -p orchestrator-core --test bdd            # @core scenarios only
cargo test -p orchestrator-core --test bdd -- --name "junction"   # scenarios whose name matches
pnpm -C app test                                      # front-end unit tests
pnpm -C app test:bdd                                  # @ui scenarios
pnpm -C app test:bdd --name "Ctrl\+W"               # @ui scenarios whose name matches
```

`test:bdd` first runs `app/e2e/prepare.mjs`, which builds the stub Claude Code and a debug build of the app into `target\bdd`. The first build takes about four minutes; later ones are incremental (about a minute, most of it the front-end build). Set `AO_BDD_SKIP_BUILD=1` to skip it when nothing has changed. The `@ui` run takes 7 to 10 minutes for 45 scenarios, longer on a busy machine; most of it is waiting for the status poller.

## Writing a scenario

1. Add it to the feature for its capability in `features/`. Write what the user does and sees ("When I close the window"), not how ("click the third button"). Tag it `@core` or `@ui`.
2. Run the runner. An undefined step fails the run and cucumber prints the step it needs.
3. Add the step:
   - `@core`: a function in the matching file under `crates/core/tests/bdd`, using the `#[given]`, `#[when]` or `#[then]` attributes. Steps call the public core API on folders inside the scenario's temp dir (`world.dir`). Wrap anything that starts a process in `off_thread`, so other scenarios run while it waits. `world.new_repo` and `world.new_repo_with_remote` copy repositories built once per run.
   - `@ui`: a function in `app/e2e/steps`. Keep it to a few lines; helpers live in `app/e2e/support` (`ui.mjs` for finding elements, clicking, typing, reading terminals and the editor; `sessions.mjs` for opening sessions). Act with real input (`click`, `press`, `typeText`) and assert on what is shown, found by role, accessible name or label.
4. Make it fail: break the behaviour it describes and check the scenario fails with a message that says why. A scenario that still passes tests nothing.

Waits never use fixed sleeps: `until(what, check, timeout)` polls and, on timeout, says what it waited for and what it last saw. In cucumber-js, `Given`, `When` and `Then` are interchangeable, so define each step text once.

## The stub Claude Code

`@ui` scenarios never run the real Claude Code. `crates/claude-stub` builds `claude.exe`, and the run puts its folder first on the app's PATH. It reads and writes files in the folder named by `AO_STUB_CLAUDE_DIR`, a per-scenario temp folder:

| File | Written by | Meaning |
|---|---|---|
| `launches.log` | stub | One line per interactive launch: `new|resume <session id> <folder>` |
| `live\<session id>.json` | stub | A running session: id, folder, pid. Removed when it exits normally |
| `control\<session id>.json` | test | What that session reports, e.g. `{"status":"waiting","waitingFor":"question"}`, `{"listed":false}` (not reported at all) or `{"exit":1}` (exit with that code) |
| `control\default.json` | test | The same, for sessions without their own file |
| `agents-mode` | test | `fail` makes `claude agents --json` exit with an error; `hang` makes it hang |

Run as `claude --session-id <id>` or `claude --resume <id>`, it prints `Stub Claude Code` and `new|resume session <id>`, echoes what is typed (Ctrl+W as `<Ctrl+W>`), prints a line whenever its control file changes (as the real CLI redraws, which wakes the app's status poller), and exits when told to. Run as `claude agents --json`, it prints one entry per live session in the shape the real CLI uses for interactive sessions: `pid`, `cwd`, `kind: "interactive"`, `startedAt`, `sessionId`, `name`, `status` (`busy`, `idle` or `waiting`) and, when waiting, `waitingFor`.

Steps control it in the user's words: "When Claude in "alpha" asks for permission" writes `alpha`'s control file. A status change can take up to the poller's quiet interval (15 s) plus a query to show, so status steps wait up to 30 s.

The shape was last checked against the real CLI by hand on 2026-11-16, with Claude Code 2.1.326: interactive entries had `cwd`, `kind`, `name`, `pid`, `sessionId`, `startedAt` and `status`. No session was waiting at the time, so `waitingFor` was not seen live; its form comes from the fixture in `crates/core/src/status.rs`. To check again, run `claude agents --json` while a session waits for permission and compare.

Run as `claude -p /usage …`, it prints fixed plan limits. `crates/claude-stub` also builds a stub `codex.exe`, which answers only the usage request of `codex app-server`, so the suite never asks a real provider for usage. Hermes does not run on Windows.

`crates/claude-stub` also builds `ao-proc.exe`, which lists every process with its parent, start time and whether it is still running, so the run can find what the app started and tell it from a later process that reused its id.

## Isolation

Each `@ui` scenario gets a fresh folder under `%TEMP%\ao-bdd\run-<time>\` and a freshly started app. A restart costs about two seconds; resetting a running app could not clear its terminals, statuses and page state as reliably. For each start the app gets:

- `LOCALAPPDATA` pointing into the scenario folder, so `state.json` is a throwaway copy, seeded with `pwsh.exe -NoLogo -NoProfile` as the shell.
- `WEBVIEW2_USER_DATA_FOLDER` pointing into the scenario folder, so the WebView2 profile is new too.
- The bundle identifier `dev.agenticorchestrator.bdd` (from `app/e2e/tauri.bdd.json`, passed to `tauri build --config`), so it does not collide with a copy of the app you have open.
- WebView2 remote debugging on a free port, which the run drives over the Chrome DevTools Protocol.
- The environment of the run minus `NO_COLOR`, `CLAUDECODE`, `CLAUDE_PID` and `CLAUDE_CODE_*`, with the stub first on PATH.

Every repository is created per scenario inside the scenario folder, with a local git identity and signing off. After each scenario the app is stopped by its process id with everything it started, and the run fails if any process the app started is still running. The scenario folder is deleted when the scenario passed.

## When a scenario fails

The report names the step and the reason, e.g. `Timed out after 30s waiting for the "alpha" tab to show "Finished". Last seen: the tab reads "alpha · main · Idle · 3s"`. A screenshot of the window and any page errors are attached to the HTML report at `%TEMP%\ao-bdd\ui-report.html` and saved under `%TEMP%\ao-bdd\run-<time>\artefacts`; the run prints that folder. The failed scenario's folder (repositories, `state.json`, stub files) is kept beside it.

## Known limits

- The `@ui` run needs real windows, so it cannot run in a headless session. To stay out of your way each test window cannot take keyboard focus, stays off the taskbar, and parked above and left of the primary monitor with a 20-pixel corner showing. It flashes at a normal position for a moment at start-up before it is parked. Windows may still show a notification when a session needs you.
- The parked window is 1400 by 900 physical pixels, so on a display scaled above 100% the page is narrower than in the real app.
- The window is driven with keyboard and mouse events sent to the page. Window-manager behaviour (dragging, snapping, the real minimise and maximise) is not exercised; the "Many sessions" widths are set with page emulation, not by resizing the window.
- The folder picker is native and cannot be driven. Scenarios type the folder into the New session dialog instead, which the dialog supports.
- Terminal text is read from xterm.js's buffer through React's internals, because the WebGL renderer draws to a canvas.
- The run writes the test build's saved window state to `%APPDATA%\dev.agenticorchestrator.bdd\.window-state.json` before each start; that is how the window is parked and kept unfocused. The real app's saved state is under a different identifier and is not touched.
- Debug builds regenerate `app/src/bindings.ts` at start-up; the content is unchanged unless commands changed.

macOS UI testing remains manual; no automated macOS harness is planned. Windows
has the automated `@ui` suite; Linux automation remains phase 5 work.

## macOS manual smoke checklist (phase 3)

Run against WKWebView using `pnpm -C app tauri dev`. Set
`AGENTIC_ORCHESTRATOR_STATE_DIR` to a fresh absolute temporary directory before
launching, and use disposable repositories with a local Git identity, signing
disabled, and a local bare remote for push tests. Never use a working repository
for discard/removal checks. Restart with the same temporary state for persistence
checks. The macOS identifier is `dev.agenticorchestrator.desktop`; Windows keeps
`dev.agenticorchestrator.app`. Window geometry uses Tauri's identifier-specific
store, separate from the overridden session state.

For deterministic status scenarios, build `cargo build -p claude-stub`, put the
stub executable directory first on the captured login-shell PATH and set
`AO_STUB_CLAUDE_DIR` to a fresh temporary directory. Verify the terminal prints
`Stub Claude Code` before proceeding; use the control files described above to
produce each reported state. If the login shell replaces PATH, use a disposable
login-shell wrapper that exports the stub directory before executing the real
shell; do not change your normal shell configuration. Supply a POSIX shell in the
isolated app settings. For reload scenarios, use the WKWebView inspector's reload
operation in the debug build.

Walk each `@ui` scenario in the feature files by hand, including every Examples
row. Substitute Cmd for app-level Ctrl shortcuts and Ctrl+Enter submissions;
keep Ctrl+Tab/Ctrl+Shift+Tab for tab cycling and **Ctrl+W inside a terminal** for
word deletion. Cmd+W closes the selected session even inside a terminal. Use
native traffic lights for the window-control assertions. Substitute POSIX paths
and shell commands for Windows fixtures.

All boxes below are pending until observed on a real Mac; a successful build or
unit test does not count as a smoke pass.

### Feature scenarios

**changes.feature**

- [ ] [The changes list shows changed files with line counts](../features/changes.feature#L87)
- [ ] [Changes are shown as a tree of folders, or as a flat list](../features/changes.feature#L98)
- [ ] [Editing a file and saving it](../features/changes.feature#L107)
- [ ] [A file changed on disk while I have no edits reloads](../features/changes.feature#L116)
- [ ] [A file changed on disk while I have unsaved edits asks me and never overwrites silently](../features/changes.feature#L123)
- [ ] [Staging a file and committing it](../features/changes.feature#L134)
- [ ] [Discarding a folder of changes after confirming](../features/changes.feature#L162)

**leaving.feature**

- [ ] [Closing a session with unsaved edits warns](../features/leaving.feature#L6)
- [ ] [Closing the window with a running session asks first](../features/leaving.feature#L14)
- [ ] [Closing the window with unsaved edits asks first](../features/leaving.feature#L21)
- [ ] [Cancelling keeps everything alive](../features/leaving.feature#L29)
- [ ] [Confirming stops the sessions and closes the app](../features/leaving.feature#L38)
- [ ] [With nothing at stake the window closes immediately](../features/leaving.feature#L46)

**many_sessions.feature**

- [ ] [A repository with one session shows one tab named after it; more sessions get a group label](../features/many_sessions.feature#L7)
- [ ] [The window controls stay fully visible and usable with many sessions open](../features/many_sessions.feature#L26)
- [ ] [Sessions that do not fit are listed in the overflow menu](../features/many_sessions.feature#L39)
- [ ] [Dragging a tab onto another moves it there, and the order is kept after a restart](../features/many_sessions.feature#L52)
- [ ] [The active tab is fully visible after switching sessions by keyboard](../features/many_sessions.feature#L61)

**preview.feature**

- [ ] [A changed image opens as an image](../features/preview.feature#L19)
- [ ] [Reading Markdown as a page, with nothing in it running or loaded from the web](../features/preview.feature#L27)

**review.feature**

- [ ] [Sending a note pastes it into Claude's prompt](../features/review.feature#L27)
- [ ] [Closing a session with unsent notes warns](../features/review.feature#L37)

**search.feature**

- [ ] [Opening a search result at its line](../features/search.feature#L28)
- [ ] [Going to a file by name](../features/search.feature#L37)
- [ ] [Going to a session by name](../features/search.feature#L43)

**sessions.feature**

- [ ] [Starting a session in a repository folder](../features/sessions.feature#L6)
- [ ] [A second session in the same folder is refused](../features/sessions.feature#L28)
- [ ] [Restored sessions offer to resume or start fresh](../features/sessions.feature#L34)
- [ ] [Resuming keeps the conversation, starting fresh begins a new one](../features/sessions.feature#L40)

**state.feature**

- [ ] [The app reports an unreadable state file and never overwrites it](../features/state.feature#L23)

**status.feature**

- [ ] [The tab shows what Claude Code is doing](../features/status.feature#L41)
- [ ] [Finished is not shown for the tab I am looking at](../features/status.feature#L57)
- [ ] [Finished clears when I view the tab](../features/status.feature#L63)
- [ ] [A session stuck before Claude Code reports it asks me to check the terminal](../features/status.feature#L74)
- [ ] [Jumping to the sessions that need me, most urgent first](../features/status.feature#L81)
- [ ] [The overview badge counts the sessions that need me](../features/status.feature#L94)
- [ ] [Status is unknown while Claude Code cannot report it, and the terminal keeps working](../features/status.feature#L103)

**terminals.feature**

- [ ] [Output is kept when switching tabs](../features/terminals.feature#L23)
- [ ] [Output is kept when the window reloads](../features/terminals.feature#L31)
- [ ] [Closing a session ends Claude Code and everything started in its shells](../features/terminals.feature#L40)
- [ ] [A shell that exits straight away shows as exited](../features/terminals.feature#L47)
- [ ] [Ctrl+W in a terminal goes to the program, not to the app](../features/terminals.feature#L61)
- [ ] [Ctrl+W outside a terminal asks to close the session](../features/terminals.feature#L68)
- [ ] [Finding text in a terminal's output](../features/terminals.feature#L90)

**usage.feature**

- [ ] [Seeing the limits of each agent](../features/usage.feature#L69)

**worktrees.feature**

- [ ] [Closing a session and discarding its worktree](../features/worktrees.feature#L127)
- [ ] [Removal is not offered for a folder the app did not create](../features/worktrees.feature#L137)

### Native window and WebKit checks

- [ ] Drop a file from Finder on a terminal, at 100% and 125% zoom: its path is typed there, and a drop on the IDE pane types nothing. Drop a screenshot on Claude Code and check it attaches the image.
- [ ] Cmd+click a web address in a terminal: it opens in the default browser.
- [ ] Traffic lights remain visible and clickable in loading, error and ready screens, with no duplicate HTML window controls or overlap with tabs.
- [ ] Drag the title bar; minimise/restore, maximise and enter/leave fullscreen. Restore geometry after restarting.
- [ ] Cmd+Q, app-menu Quit and Dock > Quit show the existing confirmation for running sessions and unsaved edits, including while minimised. Cancel preserves processes, buffers and edits. Repeated requests keep one confirmation. Confirm exits once and kills child processes.
- [ ] With nothing at stake, both window close and native Quit exit immediately; no invisible process remains. Quit also works during loading and after a startup error.
- [ ] Cmd+N/J/0/1–9/backslash/W work with terminal and nonterminal focus; Ctrl+Tab/Shift+Tab cycle; Cmd+Tab remains OS app switching. Labels show Cmd. Ctrl+W and Ctrl+C still reach the terminal program.
- [ ] Cmd+Enter starts a session and commits staged changes; plain Enter and Ctrl+Enter do not submit those forms on macOS. Cmd+S saves in Monaco.
- [ ] Cmd+C copies terminal selection; Cmd+V and right-click paste multiline text through xterm bracketed paste. Right-click with a selection copies it. Verify text-field and editor copy/paste too, with no clipboard permission errors.
- [ ] Minimise and restore with terminal output and an editor open. Check visibility-driven polling pauses while minimised and resumes on restore; inspect `document.hidden` in WKWebView. If WebKit does not report minimisation, add a shared native-window visibility signal before marking this passed.
- [ ] Monaco loads its worker without CSP/worker errors; editing, diffing, scrolling and saving work. Inspect the debug console for worker and clipboard failures.
- [ ] Scrollbars and tab overflow remain usable; the tab strip has no visible scrollbar. Check system and custom terminal fonts.
- [ ] With the app unfocused, trigger permission/input/finished states through the stub; verify notifications and attention behaviour with macOS notifications enabled, and usable behaviour when permission is denied.
- [ ] Agents: start one tab each with Claude Code, Codex and Hermes, with and without a starting prompt, and check the right program runs. In a background Codex or Hermes tab, sustained output shows Working, then Finished after about 3 s of quiet. Switching tabs, resizing the window and typing must not flip an idle Codex or Hermes tab to Working, and an idle agent's own animation must not keep it Working. Stop each tab: Codex offers "Continue latest session", Hermes and Claude Code offer "Resume conversation" and land in the same conversation. "Pick a session…" on a Codex tab lists only that folder's Codex sessions. Switch a stopped tab's agent from the banner, start it fresh, and check that state saved by 0.3.3 opens with every tab as Claude Code.
- [ ] Plan usage: the status bar figures match `/usage` in Claude Code and `/status` in Codex. The details open above the status bar, close on Escape (focus returns to the button) and on an outside click, and Refresh works. Check light, dark and Black themes and the narrowest window. An agent that cannot report shows a dash and its reason without affecting the others. With the network off, Refresh marks the figures `(old)`.
- [ ] New-worktree previews use `/` with default and custom roots, including a root-directory override. Windows path preview unit tests remain green.

### Validation record — 2026-11-17

- Passed: `cargo test --workspace` with native process/watch access (118 core unit tests, 8 app unit tests, 47 core scenarios / 215 steps).
- Passed: `cargo clippy --workspace --all-targets -- -D warnings`.
- Passed: frontend build and 141 frontend unit tests.
- Launched: `pnpm -C app tauri dev` with isolated session state; compilation completed and the native executable started.
- Blocked: visual/native interaction checks above. The computer-use provider could not attach to the unbundled dev executable or its bundle identifier, so no visual checklist item is claimed as passed. Clipboard, minimisation visibility, Monaco runtime workers and notifications remain unverified.
- Pending: all five checks on native Windows, including the Windows-only `pnpm -C app test:bdd`. Do not infer Windows verification from Mac results.

## macOS packaging validation (phase 4)

Build on the target architecture with `pnpm -C app package:macos`. Mount the DMG
from `target/<host-triple>/release/bundle/dmg/`, verify the app, Applications
shortcut and readable **Read Me First.txt** are present, then copy the application
into a temporary installation directory (or Applications), and eject the image
before testing.
Launch the copied app with `AGENTIC_ORCHESTRATOR_STATE_DIR` set to a fresh
absolute directory. Verify the window loads, tool discovery finds Claude and
Git, a disposable repository session starts, and native Quit stops the session
and exits. Restart with the same isolated state to check persistence.

This validates the copied bundle rather than the development executable.
Separately test a browser-downloaded copy on another Mac of the matching
architecture to exercise quarantine and the documented Open Anyway workflow.
Do not remove quarantine attributes or disable system security protections.
Packaging checks do not replace the phase 3 checklist or native Windows checks.

### Phase 4 validation record — 2026-11-17 (Apple Silicon)

- Passed: launcher `sh -n` and disposable mock-tool checks for first build,
  cached launch, changed commit, failed build without launch/stamp update,
  missing prerequisites, a repository path containing spaces and an unrelated
  working directory. Finder double-click behaviour remains a manual check.
- Passed: native `cargo test --workspace` (118 core unit tests, 8 app unit tests,
  47 core scenarios / 215 steps), strict clippy, frontend build and 141 unit tests.
- The temporary Rust toolchain warns that debug-info stripping cannot load
  `libLLVM.dylib`; compilation succeeds. The sandbox initially blocked
  `hdiutil` with “Device not configured”; packaging was retried with native
  disk-image access.
- Passed: `pnpm -C app tauri build` with native disk access produced
  `Agentic Orchestrator.app` and `Agentic Orchestrator_0.2.0_aarch64.dmg`.
  Bundle identifier and version were `dev.agenticorchestrator.desktop` / `0.2.0`.
- Passed: mounted the DMG read-only, copied its app into a temporary directory
  containing spaces, ejected the image and launched the copied executable with
  isolated session state. Computer use successfully attached to this bundled app.
  WKWebView displayed the empty overview with Cmd shortcut labels and no missing
  tool banner. Git resolved the disposable repository and branch; Claude Code
  launched in its terminal and displayed the folder trust prompt. The trust
  prompt was left unanswered; no agent task was submitted.
- Passed: native Cmd+Q exited the copied app. A native process-list check found
  no remaining installed-app or disposable-session processes; isolated
  `state.json` existed and the app log contained no errors. This narrow quit
  check does not establish confirmation behaviour for running/unsaved work.
- Pending: browser-downloaded quarantine/Open Anyway behaviour on another Mac,
  Intel builds, upgrade/persistence interaction checks, the remaining phase 3
  native checklist and all five native Windows checks. The earlier phase 3
  provider attachment failure applied to the unbundled development executable;
  it did not prevent the installed-bundle checks above.

### Installation guidance verification — 2026-11-17 (Apple Silicon)

- Passed: `pnpm -C app package:macos` built the host app and DMG under
  `target/aarch64-apple-darwin/release/bundle/`. The existing temporary-toolchain
  LLVM stripping warning was non-fatal. The packaging command replaces Tauri’s
  stock DMG creation so a loose installation guide can be included.
- Passed: mounted the DMG read-only; verified the application bundle,
  `/Applications` shortcut and nonhidden `Read Me First.txt`. The guide bytes
  matched the repository source file. Finder displayed all three items and
  Quick Look displayed the full numbered Open Anyway instructions, architecture
  requirements, upgrade guidance and Apple support link. The image was ejected
  after verification.
- Passed: packaging script syntax and disposable mock-tool checks covering
  staging paths containing spaces, app/shortcut/guide inclusion, cleanup after
  success or disk-image failure, and no packaging after an app-build failure.
  README, development docs and the DMG guide agree on the first-launch steps.
- Phase 4 installation guidance is included and verified. The earlier local
  installed-app results remain recorded above. Browser-downloaded Gatekeeper
  behaviour, Intel builds, upgrades/persistence, native Windows regression
  checks and the outstanding macOS manual smoke checklist remain pending.
- macOS UI automation is deliberately excluded. Windows has the automated
  `@ui` harness; Linux automation remains phase 5 work.

### Windows regression validation record — 2026-11-19 (Windows 11, v0.3.3)

- Passed: `cargo test --workspace` (145 core unit tests with 1 ignored, 8 app
  unit tests, 47 core scenarios / 215 steps).
- Passed: `cargo clippy --workspace --all-targets -- -D warnings`.
- Passed: `pnpm -C app build` (only the existing chunk-size warning) and 141
  frontend unit tests.
- Passed: `pnpm -C app test:bdd` (47 `@ui` scenarios / 330 steps).
