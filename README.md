# AC War Room: an AI War Room for Clash of Clans

**Clash of Commits 2026 · PS-AI-03 — Autonomous Team of AI Problem-Solvers (Clash of Clans AI War Room)**

AC War Room is a desktop app where a team of specialised AI agents scout enemy bases, debate attack plans, schedule village upgrades and check each other's work. The player gets a plan the whole team has argued over and verified, not one chatbot's guess.

[Watch the USB capture replay](docs/media/clash-usb-replay.gif). It shows six Clash of Clans frames captured from a Motorola Edge 60 Pro over 25 seconds. You can view it without installing Studio or configuring a model.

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

- **Battle.** Attach an enemy base screenshot. Scout → Tactician → Critics ⇄ revisions → Chief Reviewer → **attack blueprint**. The blueprint is drawn on the map with toggleable layers: defenses by threat, Clan Castle range, trap zones, entry arrow, funnel path and numbered spell drops.
- **Village.** Paste the in-game data export or describe your builders. Scout → Economy → automatic rule checks → Critics ⇄ revisions → Chief Reviewer → **upgrade timeline**. The timeline shows builder and lab lanes, with the war window shaded.

**Live USB coaching** is available in the desktop War Room. Connect an unlocked Android phone with USB debugging enabled, open Clash of Clans and choose **Live USB**. **Start coaching** sends a screenshot to your selected hosted vision model every 3, 5 or 10 seconds, as replies allow. **Ask now** captures a new frame for your question. [Phone setup and capture-only check](WAR-ROOM.md#live-usb-coaching)

## Teamwork and guardrails

- **Agents genuinely disagree.** Critics must approve, and the Tactician has to answer each objection, accepting or rejecting it with evidence. Every turn is visible in the live debate, round by round.
- **Judge or no-judge.** With the Chief Reviewer turned off, the team runs in consensus mode: every agent must agree, or the run ends with "No consensus" and a minority report.
- **Rules no model can talk around.** Some rules are checked in code, not by a model:
  - no hero upgrade overlapping war or Clan War League
  - no idle builders or lab
  - no double-booked builder
  - the army must use real troops and spells, fit the Town Hall's housing and spell capacity, and list each hero once

  A violation goes back to the agent for revision. If it still can't be fixed, the run is blocked.
- **LLMs decide what; code decides when.** Agents choose and rank the upgrades; a deterministic scheduler places them on builders, skips upgrades already in progress, and holds hero upgrades until after the war.
- **Memory.** Player rules, the profile (Town Hall, hero levels, goals; fetchable from the official Clash of Clans API), the war schedule and every past attack with its stars and %. Attacks that failed are flagged to the Tactician so they aren't repeated.
- **Cost limits.** Every run has a cap on model calls and tokens, with live meters. The run stops cleanly when it hits the cap.
- **Human control.** Pause, resume and stop any run, or type a **commander override** that every later agent must follow.


## Run it

AC War Room runs inside **AC Council Studio**, a portable Windows desktop shell (Electron). This repository contains its source and integration tools. With a writable copy of the Windows Studio installation, close Studio and run the following from the repository root. Replace the example path with your executable.

```powershell
$studio = "C:\Apps\AC Council Studio\AC Council Studio.exe"
py -3 integrate.py $studio
& $studio
```

- **Bundled CLI agents:** to include the pinned Codex and Gemini CLI packages, run `npm ci --prefix agents` from the repository root before integration.
- **Local models:** install [Ollama](https://ollama.com) and run `ollama pull qwen3-vl:4b-instruct`, `ollama pull qwen3:4b-instruct`, `ollama pull qwen3:4b` and `ollama pull gemma4:e2b`.
- **Hosted models:** open **Settings → Provider API keys** and pick the models under **War Room team**. For the strongest battle plans, use Gemini for the Scout and Tactician.
- **Clash of Clans API (optional):** add a token under **Provider API keys → coc**. The token must be registered for your IP address at developer.clashofclans.com.

Run the offline suite from the repository root with Node.js 24. The tests cover Battle and Village planning, guardrails, session control and USB coaching using scripted providers and simulated captures.

```powershell
node --test test/warroom.test.js test/usb-live.test.js
```

To rebuild the Windows shell from an AC IDE portable archive, see the [Studio build instructions](docs/STUDIO.md#install-locally).

## Code map

| Path | What it is |
|---|---|
| `runtime/warroom.js` | War Room engine: roles, debate rounds, consensus, guardrails, scheduler, pause/override, budget |
| `runtime/gamedata.js` | Troop, spell and hero rules for army validation |
| `runtime/coc.js` | Clash of Clans API client and village-export summariser |
| `runtime/providers.js` | Model adapters for Ollama, OpenAI, Anthropic and Gemini (vision and token metering) |
| `runtime/usb-live.cjs` | Android screen capture through ADB and the desktop coaching loop |
| `ui/warroom.*` | War board: map overlay, timeline, briefing, guardrails, team and memory dialogs |
| `WAR-ROOM.md` | Full feature guide |

Planning runs, debates, attached screenshots and memory are stored locally in SQLite. Live USB coaching sends its frames to the selected provider while the session is active.

## Honest limits

- Small 4B local models work end to end but make weaker plans; hosted vision models read real base screenshots far better.
- Defense positions come from a vision model and are approximate.
- Town Hall capacities in the army validator are approximate.

The original Council source is available under the [0BSD license](LICENSE). See the [publication notes](docs/STUDIO.md#publication-scope) for the Windows shell, icons and branding.
