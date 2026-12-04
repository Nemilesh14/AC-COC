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
  - The **Base map** tab draws defenses by threat level, Clan Castle range, trap zones, the entry arrow, the funnel path and numbered spell drops over the screenshot. Each layer can be toggled.
  - After the plan, upload a **raid frame** to get a live callout pinned on the map.
  - **Record the result** (stars, %, notes) so the next plan learns from it.
- **Village** (castle icon). Attach the in-game data export (*Settings → More Settings → Data Export*), screenshots or plain-text notes. Flow: Scout reads the village state → Economy proposes a 14-day schedule → automatic rule checks → Critics ⇄ revisions → Chief Reviewer → **upgrade timeline**.
  - **The agents decide what to upgrade and in what order; code decides when and on which builder.** The scheduler in `runtime/warroom.js` (`packSchedule`) skips upgrades that are already in progress, starts work as soon as a builder or the lab frees up, and holds hero upgrades until after the war unless other work would otherwise sit idle. LLMs reason about priorities and code enforces the constraints, so even 4B local models produce valid timelines.
  - The timeline shows builder, lab and pet lanes, busy time and shaded war windows. Any item that broke a rule is outlined in red.

## Live USB coaching

The [USB replay](docs/media/clash-usb-replay.gif) shows six frames captured from a Motorola Edge 60 Pro over 25 seconds. The original frames measured 2712 × 1220. The replay demonstrates capture. The coaching session described below also requires a responding vision model.

1. Install Android SDK Platform-Tools and put its `platform-tools` directory on `PATH`. Studio can also find `platform-tools\adb.exe` beside its executable or under an Android SDK configured through `ANDROID_HOME` or `ANDROID_SDK_ROOT`.
2. Connect one unlocked Android phone with a USB data cable. Enable **Developer options → USB debugging**, accept the phone’s authorization prompt and open Clash of Clans.
3. In Studio, save your provider key under **Provider API keys**. Open **Live USB**, enter a vision-capable OpenAI, Google or Anthropic model in `provider/model` format, choose 3, 5 or 10 seconds and select **Start coaching**. Studio resizes each frame to a maximum dimension of 1440 pixels and sends a JPEG to that provider. Slow replies can extend the interval.
4. Enter a question and select **Ask now** for advice on a fresh frame. Select **Stop** or close the settings dialog to end capture.

To check capture locally with ADB on `PATH`, run the following from the repository root in PowerShell with Node.js 24. The first command should list one USB phone with status `device`. The second saves a PNG in the current folder without contacting a provider.

```powershell
adb devices -l
node -e "const {screenshot}=require('./runtime/usb-live.cjs'); screenshot().then(png=>require('node:fs').writeFileSync('usb-frame.png',png)).catch(e=>{console.error(e.message);process.exitCode=1})"
```

## Memory, rules and cost limits (brain icon)

- **Player rules** are sent to every agent. These built-in rules are also checked in code, so no model can talk its way past them:
  - no hero upgrades overlapping a war or Clan War League window
  - no double-booked builder or lab
  - no idle builders or lab
  - offense before defense (optional)

  A violation sends the plan back for revision, and the run is blocked if it can't be fixed.
- **Army validation.** Real troop and spell names, housing and spell capacity per Town Hall, heroes listed once and only when unlocked. This catches made-up units such as "Flame spell" or "40 Grand Wardens".
- **War schedule.** Set the next war start, or mark it as Clan War League (7 days).
- **Player profile.** Town Hall, hero levels and goals, typed in or fetched with the official Clash of Clans API. The API token is stored under *Provider API keys → coc* and must be registered for your current IP address at developer.clashofclans.com.
- **Past attacks.** Every blueprint is saved. Recorded outcomes are fed back to the Tactician, and failed strategies (fewer than 2★) are flagged so they aren't repeated.
- **Budget.** Maximum model calls and tokens per run, shown live on the *Guardrails & budget* tab. The run stops cleanly when the limit is reached.

## Human control

Every run has **Pause / Resume**, **Stop** and a **Commander override** box. Overrides are injected into every later agent call and take priority over the agents' own judgement.

## Architecture

```
ui/warroom.{js,css}  War board: map overlay, timeline, briefing, guardrails, team and memory dialogs
ui/home.*            Shared Studio shell (rail, sidebar, composer, live debate transcript)
runtime/home.cjs     Controller: war actions → service IPC
runtime/service.cjs  Background process hosting the engines
runtime/warroom.js   War Room engine: roles, debate rounds, consensus, guardrails, pause/override, budget
runtime/gamedata.js  Troop/spell/hero rules for army validation
runtime/coc.js       Clash of Clans API and village export summariser
runtime/usb-live.cjs Android USB screenshot capture and hosted vision coaching
runtime/providers.js Model adapters (images + token usage for Ollama, OpenAI, Anthropic, Gemini)
```

Runs, events, screenshots and memory live in one local SQLite file (`council.sqlite`), so every debate can be replayed from the sidebar.

## Run and test

[Install the source into a local Studio shell](docs/STUDIO.md#install-locally). For the default planning team, start Ollama and pull the models listed in the agent table. Run the automated tests from the repository root with Node.js 24. They use scripted model responses and simulated captures and can run offline.

```powershell
node --test test/warroom.test.js test/usb-live.test.js
```
