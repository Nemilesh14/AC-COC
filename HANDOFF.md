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

## Keeping this current

After a feature lands, update the relevant section with its entry point, storage or IPC changes, and the checks actually run. Record unfinished work here with the affected file and a reproducible next step.
