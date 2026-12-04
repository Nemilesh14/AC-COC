# AC War Room: an AI War Room for Clash of Clans

**Clash of Commits 2026 · PS-AI-03 — Autonomous Team of AI Problem-Solvers (Clash of Clans AI War Room)**

AC War Room is a desktop app where a team of specialised AI agents scout enemy bases, debate attack plans, schedule village upgrades and check each other's work. The player gets a plan the whole team has argued over and verified, not one chatbot's guess.

![War Room replay: Battle then Village](docs/media/war-room-replay.gif)

**Battle:** the War Room asks for the attacker's camp capacity, and the Scout maps the defenses. Code rejects a 310/300 army. A Critic objects to the top-left entry, and code rejects the Tactician's "fix" because the entry didn't change. The Tactician then moves the entry to the bottom-right, and the map shows the old and new entry with the resolved objection. **Village:** the lab is idle and both builders free up in 3 hours. A commander override says the war starts in 10 hours. Code moves both hero upgrades after the war and catches a 25-hour builder gap. The final timeline lists what moved and why.

Replay both runs yourself with one command, without a phone, a model or an API key (Node.js 22.5 or later):

```bash
node demo/replay.js
```

It prints every decision and writes `demo/out/war-room-replay.html`, which plays the runs in the real War Room UI. These two runs are **scripted**: the agent outputs were written by hand to reproduce the judging scenarios. The engine, guardrails, objection ledger and scheduler that act on them are the real code. Real runs can be [recorded and replayed the same way](WAR-ROOM.md#replay-recorded-runs).

## The agents

| Agent | What it does |
|---|---|
| **Scout** | Reads base screenshots (vision model) or village data. Maps every key defense, the Clan Castle range and weak points as coordinates on the image. |
| **Battle Tactician** | Plans the army, hero abilities, spell drops, entry point, funnel and timed raid callouts. During the raid it turns a live frame into the next call. |
| **Critic** (1–4) | Hunts for what will go wrong: trap zones, the Clan Castle lure, pathing and funnel failures, spell timing, rule violations. Has to approve before the plan moves on. |
| **Upgrade & Economy** | Prioritises builder, Laboratory, hero and equipment upgrades, magic items and the loot plan. |
| **Chief Reviewer** | Final check against the evidence, the critiques, the player's rules, past results and the budget. Writes the plain-English briefing. |

Each agent can run on a different model: local (Ollama: Qwen3, Qwen3-VL, Gemma), hosted APIs (Google Gemini, OpenAI, Anthropic), or **CLI agents** (Claude Code, Codex and Gemini CLI).

## Team builder and multi-account CLI agents

- **War Room team → Team:** every seat has its own provider, account, model and effort (Low/Med/High). Sliders set the agents in the debate (2–5), the debate rounds and the agents running at once. One switch picks between **Chief Reviewer judges** and **No judge · consensus**.
- **War Room team → Accounts:** Studio can bundle Codex and Gemini CLI during installation. Claude Code uses your local install. Add as many accounts per CLI as you like. Each gets its own sign-in folder and an **N at once** instance limit, so two seats can share one account or use two different accounts of the same CLI in parallel.

## Two modes, one engine

- **Battle.** Attach an enemy base screenshot. Scout → Tactician → Critics ⇄ revisions → Chief Reviewer → **attack blueprint**. The blueprint is drawn on the map with toggleable layers: defenses by threat, Clan Castle range, trap zones, entry arrow, funnel path, numbered spell drops, and each objection with its resolution.
- **Village.** Paste the in-game data export or describe your builders. With your player loaded from the Clash of Clans API, hero, lab, pet and equipment levels come in automatically. Scout → Economy → automatic rule checks → Critics ⇄ revisions → Chief Reviewer → **upgrade timeline**. The timeline shows builder, lab, Pet House and Blacksmith lanes with the war window shaded, anything not scheduled with the reason, and what moved and why.

- **Live war.** A third mode, with a full-page board fed by the **official Clash of Clans API** (including Clan War League). It shows the score and win math, both lineups as a war map, and the coach's call as one instruction plus a plan table: attacker → target, Town Hall match-up and stars to aim for. Code checks every assignment against attacks left and stars already taken. The coach can be a signed-in CLI agent (Codex, Claude Code, Gemini CLI) with no API key, or a hosted model. Phone screen capture over USB remains an optional source for in-raid calls. [Setup](WAR-ROOM.md#live-war-coaching)

The Clash of Clans API also feeds **Village**: your real hero, lab, pet and equipment levels go to the agents and appear as bars on the timeline, and code rejects upgrades for anything already maxed.

## Teamwork and guardrails

- **Agents genuinely disagree.** Critics must approve, and the Tactician has to answer each objection, accepting or rejecting it with evidence. Every turn is visible in the live debate, round by round.
- **Judge or no-judge.** With the Chief Reviewer turned off, the team runs in consensus mode: every agent must agree, or the run ends with "No consensus" and a minority report.
- **Rules no model can talk around.** Some rules are checked in code, not by a model:
  - no hero upgrade overlapping war or Clan War League (war times come from the Clash of Clans API when a token and clan tag are set)
  - no idle builder or lab: every gap on every timeline over 2 hours is a violation
  - no double-booked builder
  - every proposed upgrade is scheduled or deferred with a visible reason; nothing silently disappears
  - the army must use real troops and spells, fit **the attacker's own** camp and spell capacity exactly, and list each hero once. If the capacity is unknown, the run asks before it plans. The enemy base's Town Hall is never used.
  - every high-severity objection must end **verified fixed** (code checks that the entry, funnel, spells, army, heroes or timing actually changed) or **dismissed with evidence** that the Critic or Chief Reviewer accepts. An open objection overrules the Chief Reviewer's approval.

  A violation goes back to the agent for revision. If it still can't be fixed, the run is blocked.
- **LLMs decide what; code decides when.** Agents choose and rank the upgrades; a deterministic scheduler places them on builders, skips upgrades already in progress, and holds hero upgrades until after the war.
- **Memory.** Player rules, the profile (Town Hall, hero levels, goals; fetchable from the official Clash of Clans API), the war schedule and every past attack with its stars and %. Attacks that failed are flagged to the Tactician so they aren't repeated.
- **Cost limits.** Every run has a cap on model calls and tokens, with live meters. The run stops cleanly when it hits the cap.
- **Human control.** Pause, resume and stop any run, or type a **commander override** that every later agent must follow. A war-time override such as *"war starts in 6 hours"* moves the run's war window, and code re-places the upgrades at once.


## Run it

**Quickest way on Windows:** close Studio and double-click `INSTALL-WAR-ROOM.cmd` in this folder. It finds your AC Council Studio, installs this version into it and opens it. It needs Python 3 and offers to install it with winget if it's missing.


AC War Room runs inside **AC Council Studio**, a portable Windows desktop shell (Electron). This repository contains its source and integration tools. With a writable copy of the Windows Studio installation, close Studio and run the following from the repository root. Replace the example path with your executable.

```powershell
$studio = "C:\Apps\AC Council Studio\AC Council Studio.exe"
py -3 integrate.py $studio
& $studio
```

- **Bundled CLI agents:** to include the pinned Codex and Gemini CLI packages, run `npm ci --prefix agents` from the repository root before integration.
- **Local models:** install [Ollama](https://ollama.com) and run `ollama pull qwen3-vl:4b-instruct`, `ollama pull qwen3:4b-instruct`, `ollama pull qwen3:4b` and `ollama pull gemma4:e2b`.
- **Hosted models:** open **Settings → Provider API keys** and pick the models under **War Room team**. For the strongest battle plans, use Gemini for the Scout and Tactician.
- **Clash of Clans API:** add a token under **Provider API keys → coc**, registered for your IP address at developer.clashofclans.com. Then fetch your player or enter your clan tag in War Room memory. The API provides your Town Hall, the war schedule and live war coaching.

Run the offline suite from the repository root with Node.js 24. The tests cover Battle and Village planning, guardrails, the objection ledger, session control, live coaching and the Clash of Clans API client, using scripted providers, simulated captures and mocked API responses.

```powershell
node --test test/warroom.test.js test/usb-live.test.js test/coc-api.test.js
```

To rebuild the Windows shell from an AC IDE portable archive, see the [Studio build instructions](docs/STUDIO.md#install-locally).

## Code map

| Path | What it is |
|---|---|
| `runtime/warroom.js` | War Room engine: roles, debate rounds, consensus, guardrails, scheduler, pause/override, budget |
| `runtime/gamedata.js` | Troop, spell and hero rules for army validation |
| `runtime/coc.js` | Clash of Clans API client (player, current war, Clan War League) and village-export summariser |
| `runtime/recorder.js` | Records runs (`WAR_ROOM_RECORD`) and replays them without a model |
| `demo/replay.js` | One-command replay of recorded runs in the terminal and the real War Room UI |
| `runtime/providers.js` | Model adapters for Ollama, OpenAI, Anthropic and Gemini (vision and token metering) |
| `runtime/usb-live.cjs` | Live coaching loop: Clash of Clans API war state or ADB screen capture, with CLI or hosted coaches |
| `desktop/live.{js,css}` | Live war mode: score, win math, war map and the coach's plan table |
| `ui/warroom.*` | War board: map overlay, timeline, briefing, guardrails, team and memory dialogs |
| `WAR-ROOM.md` | Full feature guide |

Planning runs, debates, attached screenshots and memory are stored locally in SQLite. Live coaching sends the current war state (and, with the USB source, screen frames) to the selected coach while the session is active.

## Honest limits

- Small 4B local models work end to end but make weaker plans; hosted vision models read real base screenshots far better.
- Defense positions come from a vision model and are approximate.
- When you haven't entered your own camp and spell capacity, the validator uses the maximum for your Town Hall. Under-upgraded camps can still overflow until you enter the real numbers.
- The Clash of Clans API has no base layouts or builder timers, so Battle still reads layouts from screenshots, and Village still reads builders from the data export or your notes.
- The bundled replay runs are scripted, not captured from live models. Live scouting accuracy on a fresh base screenshot still needs a real-device run.

The original Council source is available under the [0BSD license](LICENSE). See the [publication notes](docs/STUDIO.md#publication-scope) for the Windows shell, icons and branding.
