# AC War Room for Windows · Clash of Clans AI War Room

**Clash of Commits 2026 · PS-AI-03 · Autonomous Team of AI Problem-Solvers**

A team of AI agents (Scout, Battle Tactician, 1–4 Critics, Upgrade & Economy, Chief Reviewer) plans Clash of Clans attacks and village upgrades. They argue over each plan, and rules checked in code catch what a model gets wrong, so the player gets a plan that has been challenged and verified.

## Run it

1. Extract the **whole ZIP** to a writable folder on a Windows x64 PC (for example `C:\AC War Room`). Running it from inside the ZIP does not work.
2. Double-click **Open Studio.cmd** (or `AC Council Studio\AC Council Studio.exe`). If Windows SmartScreen appears, choose **More info → Run anyway**. The app opens on the War Room.
3. Pick models under **War Room team**:
   - **No API key:** a signed-in **Codex, Claude Code or Gemini CLI** (Codex and Gemini CLI are bundled; sign in under War Room team → Accounts), or local **Ollama** models (install from ollama.com, then `ollama pull qwen3-vl:4b-instruct`, `ollama pull qwen3:4b-instruct` and `ollama pull gemma4:e2b`).
   - **Hosted models:** add an OpenAI, Anthropic or Gemini key under **Council settings → Coding models & API keys → Manage API keys**.
   - **Clash of Clans API (optional):** add a token from developer.clashofclans.com, registered for your IP address, as **coc** in the same **Manage API keys** list. It provides your Town Hall and levels, the war schedule and the Live war board.

## Try it

| Mode | Give the team | Look at |
| --- | --- | --- |
| **Battle room** | An enemy base screenshot and a goal, for example "Plan a 3-star hybrid". The first run asks for your Town Hall or camp capacity. | **Teamwork** (first tab): who objected, what changed, what code checked, who decided, plus calls, tokens and time per agent. **Base map**: the blueprint with entry, funnel, spells and each objection. |
| **Village planner** | Your village data export (Settings → More Settings → Data Export) or a description of your builders, and your next war time. | **Upgrade timeline**: builder, lab, Pet House and Blacksmith lanes, the war window, what moved and why, and your hero and lab levels from the API. |
| **Live war** | Your clan tag and a coc token. | The live clan-war board: score and win math, both lineups, and the coach's plan (who hits which base), checked against attacks left and stars taken. |

During a run, use **Pause**, **Stop** or the **Override** box. For example, "war starts in 6 hours" moves the war window, and code re-places the upgrades.

## What is in this ZIP

| Folder | Contents |
| --- | --- |
| `AC Council Studio\` | The portable Windows app (Electron), with the War Room, bundled Codex and Gemini CLIs and Android platform tools. |
| `AC-Council\` | The full source at the release commit, with tests, the standalone browser version (`Start.bat`, needs Node.js 22.13+) and the docs (`README.md`, `WAR-ROOM.md`). |
| `usb-capture-qKX05O\` | Six real frames captured from a phone running Clash of Clans over USB, and the replay GIF. |
| `Reference\` | Design references and an earlier development snapshot. |

Source and issues: https://github.com/logeswar589/AC-COC. Licences: `AC-Council\LICENSE` (0BSD for the original Council source) and `AC Council Studio\AC IDE - ASSET PROVENANCE.txt` for the shell, icons and branding.
