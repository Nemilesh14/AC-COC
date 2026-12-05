# AC War Room — Clash of Clans AI War Room (PS-AI-03)

AC War Room is the default view of **AC Council Studio**. A team of specialised AI agents scout bases, debate attack plans, verify upgrades and brief the player. Deterministic guardrails make sure no single agent's recommendation goes out unchecked.

## Agents

| Agent | Job | Default model (local, Ollama) |
|---|---|---|
| **Scout** | Reads base screenshots or village data. Maps defenses, Clan Castle range and weaknesses as image coordinates | `qwen3-vl:4b-instruct` (vision) |
| **Battle Tactician** | Proposes the army, hero abilities, spell drops, entry, funnel and timed raid callouts. Gives live callouts from raid frames | `qwen3:4b-instruct` |
| **Critic** (1–4) | Attacks the plan: trap zones, CC lure, pathing, timing and rule violations. Has to approve before the plan moves on | `gemma4:e2b` |
| **Upgrade & Economy** | Schedules builders, the Lab, Pet House, Blacksmith, heroes, magic items and the loot plan | `qwen3:4b-instruct` |
| **Chief Reviewer** | Final verification against evidence, rules, memory and budget. Writes the plain-English briefing | `qwen3:4b-instruct` |

Any seat can use `ollama/…`, `google/…`, `openai/…` or `anthropic/…`. Open **War Room team** in the composer to choose models, the number of critics, debate rounds, reasoning level and the cost budget.

**Judge or no-judge.** With the Chief Reviewer switched off, the team runs in consensus mode. The Tactician or Economy agent and every critic must agree; if they don't after the round limit, the run ends with "No consensus" and a minority report.

## CLI agents and accounts

Any seat can also run on a **CLI agent**: Claude Code, Codex or Gemini CLI. Run `npm ci --prefix agents` before integrating to bundle Codex and Gemini CLI with Studio. Claude Code uses your installed `claude`.

- **War Room team → Accounts** lists each CLI with its sign-in status. *This PC login* uses the login already on the computer. **+ Add account** creates a separate sign-in with its own config folder (`CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `GEMINI_CLI_HOME`), and **Sign in** opens that CLI's login in a new window.
- **N at once** sets how many instances of an account can run in parallel. Two seats can share one account (two instances of one login), or use two different accounts of the same CLI side by side.
- **War Room team → Team** has a provider, account, model and effort picker for every seat, plus sliders for agents in the debate (2–5), rounds and agents running at once. The judge switch picks between *Chief Reviewer judges* and *No judge · consensus*.
- CLI agents run headless, read-only, without tools that write or browse, and with session saving turned off. Stopping a run kills their process trees.

## Modes

- **Battle** (sword icon). Attach one or more enemy base screenshots and describe the target. Flow: Scout → Tactician → Critics ⇄ Tactician revisions → Chief Reviewer → **attack blueprint**.
  - **Army capacity is the attacker's own.** The army is checked exactly (one housing space over is rejected) against your camp and spell capacity from your profile, or the maximum for your Town Hall. The enemy base's Town Hall is never used, so a TH12 attacking a TH15 is sized for TH12 camps. If your Town Hall and capacity are unknown, the run pauses before any model call and asks for them, then remembers the answer.
  - **Every serious objection is tracked to the end.** Each high-severity critique becomes an objection (O1, O2…) with the plan it was raised on. The Tactician must answer each one: *fixed*, which code verifies by checking that the relevant part of the plan (entry, funnel, spells, army, heroes, timing) actually changed, or *dismissed* with evidence, which the raising Critic or the Chief Reviewer must accept. A later revision that undoes a fix reopens the objection. Code overrules a Chief Reviewer approval while any objection is open, and the run is blocked rather than publishing the plan.
  - The **Base map** tab draws defenses by threat level, Clan Castle range, trap zones, the entry arrow, the funnel path and numbered spell drops over the screenshot. Objections sit on the map with their status, a fixed entry objection shows the old entry as a dashed arrow, and the list under the map pairs each objection with its resolution. Each layer can be toggled.
  - After the plan, upload a **raid frame** to get a live callout pinned on the map.
  - **Record the result** (stars, %, notes) so the next plan learns from it.
- **Village** (castle icon). Attach the in-game data export (*Settings → More Settings → Data Export*), screenshots or plain-text notes. Flow: Scout reads the village state → Economy proposes a 14-day schedule → automatic rule checks → Critics ⇄ revisions → Chief Reviewer → **upgrade timeline**.
  - **The agents decide what to upgrade and in what order; code decides when and on which builder.** The scheduler in `runtime/warroom.js` (`packSchedule`) starts work as soon as a builder, the lab, the Pet House or the Blacksmith frees up and holds hero upgrades until after the war unless other work would otherwise sit idle. Every proposed upgrade comes back either placed, with a plain reason for its start time, or under **Not scheduled** with the reason (already upgrading, or no Pet House until Town Hall 14). A code check fails the plan if anything disappears.
  - **No idle gaps.** The idle check scans every gap on each builder and lab timeline, not just the first job, so an 11-hour hole between two jobs is a violation.
  - **War-time overrides move the plan.** A commander override such as *"war starts in 6 hours"* or *"CWL begins in 2 days"* moves this run's war window. Code re-places the same upgrades immediately, and **What moved and why** lists each upgrade that changed builder or start time, with the reason (for example *Held until clan war ends at hour 58 so the hero is ready for war*).
  - When a coc token and clan tag are set, each Village run first reads the clan's current war from the Clash of Clans API, so the hero rule uses Supercell's real start and end times.
  - **Your account from the Clash of Clans API.** When your player is loaded in the War journal, each Village run fetches fresh levels for every hero, lab troop and spell, pet and equipment, each with its maximum. The agents plan from those levels. Code rejects any upgrade for an item the API reports as already at maximum, or above it. The timeline shows the levels as bars: heroes, the lab items furthest from max, then pets and equipment. The API has no buildings, builder timers or resources, so builders still come from the data export, screenshots or your notes.
  - The timeline shows builder, lab, Pet House and Blacksmith lanes, busy time and shaded war windows. Any item that broke a rule is outlined in red.

## Live war coaching

**Live war** is its own mode in the sidebar, next to Battle and Village. Pick a source, a coach and your clan, then select **Start**. Coaching keeps running if you switch to another mode; a green dot on **Live war** shows it is on.

The board shows:
- **Score:** stars and destruction for both clans, battle-day time left, and win math computed by code. That covers whether you are ahead or behind, the stars you need to lead, attacks left on each side, the stars still open and your best case.
- **War map:** both lineups side by side by map position. Enemy bases are outlined by stars taken (open, 1–2★, 3★). Your members show attacks left as dots. Bases and members in the coach's current plan are highlighted with **→ #n** and **← #n** tags.
- **Coach call:** one instruction and one reason, then a plan table: attacker → target, Town Hall match-up (+1 TH, mirror, −1 TH), stars to aim for and a short reason. Code removes any row for a member with no attacks left or a base already three-starred and lists what it removed.
- **Ask the coach** for an immediate answer, and **Earlier calls** for the history.

**Coach.** The default, **War Room team**, uses the seats from **War Room team**: the Tactician proposes the call, every Critic (each on its own model) checks it against the live war in parallel, and if anyone objects the Tactician revises once. Code checks the plan before and after. The board shows which model played each role, who approved or objected and why, the revision, and a consensus line (for example *Revised after 1 objection*). A Critic that fails, for example because it isn't signed in, is reported without stopping the call. You can also pick **War Room Tactician only**, a single CLI agent (Codex, Claude Code or Gemini CLI) or a single hosted API model. CLI coaches use the account signed in under **War Room team → Accounts** and need no API key. If the account isn't signed in, Studio says which one. Hosted models need their key under **Manage API keys** (Council settings → Coding models & API keys).

**Source: Clash of Clans API (default).** Studio reads your clan's current war from the official API every 30, 60 or 120 seconds. That includes Clan War League: when the clan has no regular war, Studio finds today's league war. When no new attack has landed since the last check, the board refreshes and no model is called.

1. Create a token at developer.clashofclans.com for your PC's current public IP address and save it as **coc** under **Council settings → Coding models & API keys → Manage API keys** (standalone app: `COC_API_TOKEN` in `.env`).
2. Enter your clan tag in War Room memory, or fetch your player there (the clan tag is filled in from the player).
3. The clan's war log must be public for the API to return the current war.

**Source: USB phone screen (optional).** For in-raid calls from the live screen; the board shows the latest frame next to the call. Install Android SDK Platform-Tools and put `platform-tools` on `PATH`. Studio also finds `platform-tools\adb.exe` beside its executable or under `ANDROID_HOME` or `ANDROID_SDK_ROOT`. Connect one unlocked Android phone with USB debugging enabled and open Clash of Clans. Frames are sent every 3, 5 or 10 seconds, resized to 1440 pixels. The [USB capture replay](docs/media/clash-usb-replay.gif) shows six frames from a Motorola Edge 60 Pro. To check capture alone with ADB on `PATH`:

```powershell
adb devices -l
node -e "const {screenshot}=require('./runtime/usb-live.cjs'); screenshot().then(png=>require('node:fs').writeFileSync('usb-frame.png',png)).catch(e=>{console.error(e.message);process.exitCode=1})"
```

Enter a question and select **Ask now** for an immediate answer. Select **Stop** to end coaching.

## Memory, rules and cost limits (brain icon)

- **Player rules** are sent to every agent. These built-in rules are also checked in code, so no model can talk its way past them:
  - no hero upgrades overlapping a war or Clan War League window
  - no double-booked builder or lab
  - no idle builders or lab
  - offense before defense (optional)

  A violation sends the plan back for revision, and the run is blocked if it can't be fixed.
- **Army validation.** Real troop and spell names, exact housing and spell capacity for the attacker, heroes listed once and only when unlocked. This catches made-up units such as "Flame spell" or "40 Grand Wardens".
- **War schedule.** Select **Sync war from Clash of Clans API** to load the current war or league war with its exact start and end, or set the next war start by hand.
- **Player profile.** Town Hall, army camp and spell capacity, hero levels and goals, typed in or fetched with the official Clash of Clans API. The API token is stored under *Manage API keys → coc* (Council settings → Coding models & API keys) and must be registered for your current IP address at developer.clashofclans.com.
- **Past attacks.** Every blueprint is saved. Recorded outcomes are fed back to the Tactician, and failed strategies (fewer than 2★) are flagged so they aren't repeated.
- **Budget.** Maximum model calls and tokens per run, shown live on the *Guardrails & budget* tab. The run stops cleanly when the limit is reached.

## Human control

Every run has **Pause / Resume**, **Stop** and a **Commander override** box. Overrides are injected into every later agent call and take priority over the agents' own judgement.

## Architecture

```
ui/warroom.{js,css}  War board: Teamwork, map overlay, timeline, briefing, guardrails, team and memory dialogs
server/              Standalone app (npm start): serves the same page and controller in a browser
ui/home.*            Shared Studio shell (rail, sidebar, composer, live debate transcript)
runtime/home.cjs     Controller: war actions → service IPC
runtime/service.cjs  Background process hosting the engines
runtime/warroom.js   War Room engine: memory, run control, model calls, budgets and per-agent meters
runtime/war-*.js     Battle and Village debates, objection ledger, guardrails, scheduler, war windows, prompts
runtime/gamedata.js  Troop/spell/hero rules for army validation
runtime/coc.js       Clash of Clans API (player, current war, Clan War League) and village export summariser
runtime/usb-live.cjs Live coaching from the Clash of Clans API or USB screen, with CLI or hosted coaches
runtime/recorder.js  Records runs (WAR_ROOM_RECORD) and replays them without a model
demo/replay.js       Replays recorded runs in the terminal and the War Room UI
runtime/providers.js Model adapters (images + token usage for Ollama, OpenAI, Anthropic, Gemini)
```

Runs, events, screenshots and memory live in one local SQLite file (`council.sqlite`), so every debate can be replayed from the sidebar.

## Run and test

Run `npm start` from the repository root with Node.js 22.13 or newer (24 recommended) to open the War Room in your browser, or [install it into a local Studio shell](docs/STUDIO.md#install-locally). For the default planning team, start Ollama and pull the models listed in the agent table. Run the automated tests with `npm test`; they use simulated model responses, captures and API responses, and run offline. `npm run test:e2e` runs the browser tests against the standalone app (it needs Playwright: `npm install`, then `npx playwright install chromium`).

```bash
npm test
```

## Record and replay runs

Set `WAR_ROOM_RECORD` to a folder, for example `WAR_ROOM_RECORD=recordings` in `.env` for the standalone app (`.env.example` already has it), or as an environment variable before starting Studio. Each run is saved there as JSON when it ends: the agents' real outputs, your overrides and your answers.

`npm run replay` replays every recording in `recordings/` through the current engine, guardrails, objection ledger and scheduler (or pass files: `node demo/replay.js run.json`). It prints every decision and writes `demo/out/war-room-replay.html`, which plays the runs in the War Room UI without a model or key. `npm run record-gif` turns that page into `docs/media/war-room-replay.gif` (it needs Playwright and ffmpeg).

`recordings/` is ignored by git because a run can include screenshots, village exports and player tags. Commit a recording deliberately with `git add -f` after checking it. The two runs in `test/fixtures/runs` are hand-written test fixtures used by the browser tests and CI, not demo footage.
