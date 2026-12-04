# AC War Room: an AI War Room for Clash of Clans

**Clash of Commits 2026 · PS-AI-03 — Autonomous Team of AI Problem-Solvers (Clash of Clans AI War Room)**

AC War Room is a desktop app where a team of specialised AI agents scout enemy bases, debate attack plans, schedule village upgrades and check each other's work. The player gets a plan the whole team has argued over and verified, not one chatbot's guess.


## The agents

| Agent | What it does |
|---|---|
| **Scout** | Reads base screenshots (vision model) or village data. Maps every key defense, the Clan Castle range and weak points as coordinates on the image. |
| **Battle Tactician** | Plans the army, hero abilities, spell drops, entry point, funnel and timed raid callouts. During the raid it turns a live frame into the next call. |
| **Critic** (1–3) | Hunts for what will go wrong: trap zones, the Clan Castle lure, pathing and funnel failures, spell timing, rule violations. Has to approve before the plan moves on. |
| **Upgrade & Economy** | Prioritises builder, Laboratory, hero and equipment upgrades, magic items and the loot plan. |
| **Chief Reviewer** | Final check against the evidence, the critiques, the player's rules, past results and the budget. Writes the plain-English briefing. |

Each agent can run on a different model: local (Ollama: Qwen3, Qwen3-VL, Gemma), hosted APIs (Google Gemini, OpenAI, Anthropic), or **CLI agents** (Claude Code, Codex and Gemini CLI).

## Team builder and multi-account CLI agents

- **War Room team → Team:** every seat has its own provider, account, model and effort (Low/Med/High). Sliders set the agents in the debate (2–5), the debate rounds and the agents running at once. One switch picks between **Chief Reviewer judges** and **No judge · consensus**.
- **War Room team → Accounts:** Codex and Gemini CLI come bundled; Claude Code uses your install. Add as many accounts per CLI as you like. Each gets its own sign-in folder and an **N at once** instance limit, so two seats can share one account or use two different accounts of the same CLI in parallel.

## Two modes, one engine

- **Battle.** Attach an enemy base screenshot. Scout → Tactician → Critics ⇄ revisions → Chief Reviewer → **attack blueprint**. The blueprint is drawn on the map with toggleable layers: defenses by threat, Clan Castle range, trap zones, entry arrow, funnel path and numbered spell drops.
- **Village.** Paste the in-game data export or describe your builders. Scout → Economy → automatic rule checks → Critics ⇄ revisions → Chief Reviewer → **upgrade timeline**. The timeline shows builder and lab lanes, with the war window shaded.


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

AC War Room runs inside **AC Council Studio**, a portable Windows desktop shell (Electron).

```powershell
python integrate.py "<path>\AC Council Studio\AC Council Studio.exe"
& "<path>\AC Council Studio\AC Council Studio.exe"
```

- **Bundled CLI agents:** run `npm install` in `agents/` before `integrate.py` to bundle Codex and Gemini CLI.
- **Local models:** install [Ollama](https://ollama.com) and run `ollama pull qwen3-vl:4b-instruct`, `ollama pull qwen3:4b-instruct`, `ollama pull qwen3:4b` and `ollama pull gemma4:e2b`.
- **Hosted models:** open **Settings → Provider API keys** and pick the models under **War Room team**. For the strongest battle plans, use Gemini for the Scout and Tactician.
- **Clash of Clans API (optional):** add a token under **Provider API keys → coc**. The token must be registered for your IP address at developer.clashofclans.com.

Tests (Node 22+): `node --test test/warroom.test.js`

## Code map

| Path | What it is |
|---|---|
| `runtime/warroom.js` | War Room engine: roles, debate rounds, consensus, guardrails, scheduler, pause/override, budget |
| `runtime/gamedata.js` | Troop, spell and hero rules for army validation |
| `runtime/coc.js` | Clash of Clans API client and village-export summariser |
| `runtime/providers.js` | Model adapters for Ollama, OpenAI, Anthropic and Gemini (vision and token metering) |
| `ui/warroom.*` | War board: map overlay, timeline, briefing, guardrails, team and memory dialogs |
| `WAR-ROOM.md` | Full feature guide |

All runs, debates, screenshots and memory are stored locally in SQLite, so every decision can be replayed.

## Honest limits

- Small 4B local models work end to end but make weaker plans; hosted vision models read real base screenshots far better.
- Defense positions come from a vision model and are approximate.
- Town Hall capacities in the army validator are approximate.
