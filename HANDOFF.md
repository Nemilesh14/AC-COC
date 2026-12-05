# AC Council Studio handoff

Updated 2026-12-04.

## Product and desktop entry point

The Windows Studio executable opens directly into Council. The design reference is the Council task view with a left navigation rail, project sidebar, task header, composer and changes panel. New features should use Council controls and dialogs. Open reveals the current folder in Windows Explorer, or offers a folder picker when no project is open. Terminal opens Windows PowerShell for a trusted project. Windows supplies minimize, maximize and close.

`desktop/main.cjs` owns the Electron window, single-instance handling, project selection, workspace trust, encrypted secrets and the bridge to the Council controller. `desktop/preload.cjs` exposes the two IPC operations used by the isolated renderer. `desktop/index.html` and `desktop/window.js` provide the page frame, keyboard shortcuts, model and file pickers, confirmation flow and decision report viewer. The OS handles confirmation prompts. Ctrl+O opens a folder, Ctrl+K searches tasks and Ctrl+, opens settings.

## Implementing a feature

- Change shared task layout and behavior in `ui/home.html`, `ui/home.css` and `ui/home.js`. The changes panel has matching `ui/review.*` files.
- For a Council operation, follow the existing message from `home.js` through `runtime/home.cjs` to the forked `runtime/service.cjs`. The controller owns selection, trust and user confirmation. The service dispatches requests to the task engine in `runtime/council.js`, model adapters in `runtime/providers.js` and Git or review helpers.
- For a desktop-only action, add an explicit route in `desktop/window.js` and handle it in the main process. Keep filesystem and credential operations in the main process or service. Use textContent when rendering run, report and project data.
- `integrate.py` assembles the page, installs runtime files and selects Studio's Electron entry point. The AC IDE executable still uses the original Workspace Home extension and workbench overlay. Studio does not load the editor workbench. The older project-run extension and its loopback API are separate from the active Council service and are not started by Studio.

## Data and compatibility

The portable installation stores Council runs under `data/user-data/User/globalStorage/ac-council.ac-workspace/council/council.sqlite`. Studio reuses that database. It imports existing model and sandbox configuration from the extension's global state when available. Desktop preferences, per-folder selections, trusted folder paths and OS-encrypted provider credentials live in `desktop.json` beside the `council` directory. A project requires an explicit trust decision in Council settings before it can run project tasks. Existing extension API keys must be entered once in Studio’s Council settings.

## Install and verify

Close Studio and run from the repository root on Windows, using the path to your extracted Studio executable.

```powershell
$studio = "C:\Apps\AC Council Studio\AC Council Studio.exe"
py -3 integrate.py $studio
& $studio (Get-Location).Path
```

The [build script](build/build_studio.py) calls the same installer for a rebuilt distribution. Edit the source here so changes survive integration.

The installed Studio was launched and checked on 2026-12-04. The UI exposed the Council composer and native window controls, the local service process started, and the model prompt, changes pane and search dialog opened. A paid model call, Docker coding run and tested-revision apply were outside this UI check. For changes touching execution, verify debate and project modes separately with configured providers and a disposable trusted Git repository.

## War Room (2026-12-04)

Studio now opens in War Room · Battle. Engine: `runtime/warroom.js` (shares the Council `runs`/`events` tables; adds `war_memory`, `war_assets`, `war_attacks`). Army rules: `runtime/gamedata.js`. CoC API/export: `runtime/coc.js`. UI: `ui/warroom.{js,css}` plus markup in `ui/home.html`. Controller actions are prefixed `war*` in `runtime/home.cjs`; service methods have the same names in `runtime/service.cjs`.

Checks run: `node --test test/warroom.test.js` (engine with a scripted model: both modes, guardrail revision loops, army validation, consensus failure, budget stop, pause/override/stop). In the installed Studio, real local-model runs were made in both modes: Battle with a text-described TH13 base, and Village with a war 20 h away. Not yet exercised: a real base screenshot, the Clash of Clans API (it needs an IP-registered token), and hosted models.

## USB capture and coaching

`runtime/usb-live.cjs` captures Android screenshots with ADB and manages the coaching session. The adapter in `desktop/main.cjs` resizes each image and encodes it as JPEG before calling the selected hosted provider. The [USB replay](docs/media/clash-usb-replay.gif) shows six frames captured from a physical phone over 25 seconds on 2026-12-04.

Run `node --test test/warroom.test.js test/usb-live.test.js` with Node.js 24. The USB tests inject captures and model responses to exercise callouts, on-demand questions, error handling and stopping a session. End-to-end hosted advice on a live phone remains unverified.

## Judging fixes (2026-12-04, uncommitted review branch)

- **Army capacity.** `runtime/gamedata.js` checks housing and spells exactly against the attacker's limits (`resolveLimits`: profile `armyCapacity`/`spellCapacity`, else the Town Hall maximum). `WarRoom.attackerLimits` never uses the scout's enemy Town Hall. With no capacity known, `battle()` emits a `question` event and pauses. `WarRoom.answer` (`warAnswer` in the service and controller) saves the answer to the profile and continues.
- **Objection ledger.** The `Ledger` class in `runtime/warroom.js` tracks every high-severity critique with the plan it was raised on. Fixes are verified by a plan diff in the objection's area. Dismissals need evidence plus acceptance by the raising Critic (`followUp`) or the Chief Reviewer (`objectionRulings`). An open objection overrules approval and blocks the run. The ledger is emitted as `objections` events and on the blueprint.
- **Village.** `checkSchedule` scans every gap, and the `accounted` rule catches dropped upgrades. `packSchedule` adds Pet House and Blacksmith lanes, a `why` per item, and a `deferred` list with reasons. `parseWarOverride` turns overrides such as "war starts in 6 hours" into a run-level war window, which `followWar` applies by re-packing. `scheduleMoves` lists what moved and why.
- **Clash of Clans API.** `runtime/coc.js` adds `fetchCurrentWar` (regular war, then today's CWL war), `summarizeWar`, `warSchedule` and `checkAssignments`. Service methods: `warSync` and `warLive`; `warStart` refreshes the war schedule for Village runs.
- **Live coaching.** `runtime/usb-live.cjs` takes `source: 'api' | 'usb'`, and accepts CLI seats or `tactician`, resolved in `desktop/main.cjs` with `agents.seatAccount`. CLI coaches skip the API-key check, which previously made a signed-in Codex fail with "Save your openai API key".
- **Replay.** `runtime/recorder.js` records runs when `WAR_ROOM_RECORD` is set. `node demo/replay.js` replays `demo/runs/*.json` (scripted) through the engine and writes `demo/out/war-room-replay.html` using the real UI files. `node demo/record.js` regenerates `docs/media/war-room-replay.gif`.
- **Checks run** (Linux container, Node 22.23): `node --test test/warroom.test.js test/usb-live.test.js test/coc-api.test.js` passes 30/30. `node demo/replay.js` completes both runs. The replay page was rendered in headless Chromium with no console errors. **Not run:** Studio on Windows, a real Codex/Claude/Gemini CLI turn through the live coach, the real Clash of Clans API (it needs an IP-registered token; responses are mocked from the documented shapes), and a live scout on a fresh base screenshot.

## Live war mode and Village account data (2026-12-04)

- **Live war mode:** `desktop/live.js` and `desktop/live.css` (installed by `integrate.py`) add a **Live war** rail entry and a full-page board that replaces the old settings popup. `runtime/usb-live.cjs` posts `board` (both lineups plus `warMath`) and `plan` rows (`enrichPlan`: Town Hall match-up, stars open, rows removed by `checkAssignments`). The coach now returns `{urgency, headline, why, plan}`.
- **Village account:** `service.cjs` `warStart` fetches the player from the API when `profile.playerTag` and a coc token are set. `accountProfile` sends heroes, lab, pets, equipment and the maxed list to the agents, `maxedViolations` adds the `maxed` rule, and an `account` event drives the level bars in `ui/warroom.js` (`renderAccount`).
- **Checks run:** 33/33 offline tests. The live board was rendered from the real `desktop/index.html` with a mocked 15v15 war and coach, and the Village account panel through the replay, both in headless Chromium with no console errors. Not run: Studio on Windows, a real API token or a real CLI coach.

## Standalone app, refactor, Teamwork and tests (2026-12-05)

- **Standalone:** `npm start` (`server/index.js`) serves Studio's own desktop page with `server/bridge.js` in place of the Electron preload (HTTP POST plus Server-Sent Events). It runs the unchanged `home.cjs` controller and service. It binds to 127.0.0.1 only, checks the Host header and a per-start token, and reads keys from the environment or `.env` (memory only). Data lives in `data/standalone/` (ignored by git). `Start.bat` and `start.sh` wrap it. Studio integration is unchanged: `integrate.py` copies the new flat `runtime/war-*.js` files because they sit directly in `runtime/`.
- **Refactor:** `runtime/warroom.js` is split into `war-prompts`, `war-util`, `war-ledger`, `war-guardrails`, `war-scheduler`, `war-windows`, `war-battle` and `war-village` (the last two are mixed into `WarRoom.prototype`), and formatted with Prettier at 120 columns. Verified: identical `demo/replay.js` output and identical event streams for both demo runs.
- **Teamwork tab:** the first tab on every run, built from events. The engine now meters calls, tokens in/out and time per agent (`meter.agents`) and `meter.elapsedMs`.
- **Tests:** `npm test` (39 unit tests, including `test/rules.test.js`), `npm run test:e2e` (5 Playwright tests against the standalone app), and `.github/workflows/test.yml`.
- **Not verified here:** Studio on Windows after these changes, `Start.bat` on Windows, real model or API runs. CI runs unit tests on Windows and Linux.

## No scripted runs in the app (2026-12-05)

The hand-written runs moved from `demo/runs` to `test/fixtures/runs` and are used only by tests: `e2e/standalone.e2e.js` loads them into its throwaway data folder, and CI replays them. The standalone app no longer loads them, and the UI has no scripted labels. The README keeps the walkthrough GIF (`docs/media/war-room-replay.gif`, made from those fixtures) with a caption saying so; it is documentation only, never loaded by the app. For the demo, record real runs with `WAR_ROOM_RECORD=recordings` (set in `.env.example`; the server pins it to the project folder), then `npm run replay` and `npm run record-gif`. `recordings/` is gitignored.

## Windows release (2026-12-05)

`.github/workflows/windows-release.yml` (Actions → Windows release → Run workflow) builds `AC-War-Room-Windows-x64.zip`. It runs the tests, downloads the base release's AC Council Studio ZIP, installs this commit with `integrate.py`, checks the installed files match the commit, replaces the bundled source with `git archive` of the commit and the README with `docs/RELEASE-README.md`, fails if any database, profile, key or sign-in file is packed, then publishes a release with `docs/RELEASE-NOTES.md` marked as latest. The empty `AC Council Studio/data` folder is the portable-mode marker and must stay. The same build was assembled and checked in this session (479 MB, 3,985 files, all 36 War Room files identical to the commit), but the session could not create releases, so the workflow publishes it.

## Keeping this current

After a feature lands, update the relevant section with its entry point, storage or IPC changes, and the checks actually run. Record unfinished work here with the affected file and a reproducible next step.
