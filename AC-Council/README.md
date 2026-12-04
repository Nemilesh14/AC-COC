# AC Council

**Hackathon build (PS-AI-03):** Studio opens into the Clash of Clans **AI War Room**. See [WAR-ROOM.md](WAR-ROOM.md) for the agents, modes, guardrails and the demo flow.

AC Council Studio opens a dedicated Council desktop window on Windows. AC IDE embeds the same task and review UI in Workspace Home. Both use the local Council service. See [HANDOFF.md](HANDOFF.md) for implementation and verification details.

## Install locally

Close AC IDE. From this source directory, run:

```powershell
python integrate.py "D:\AC-IDE-Windows-x64\AC IDE\AC IDE.exe"
```

For AC Council Studio, pass the path to `AC Council Studio.exe` and launch that executable. For AC IDE, use **AC IDE: Open AI Council** in the command palette. Re-running the installer updates the Council files.

## Use the council

- **Debate a question** works in an empty window. Choose the three seats, enter a request and start. Members submit independent proposals, challenge each other’s assumptions and revise their recommendations. The judge scores correctness, feasibility, security, performance and complexity.
- **Build in this project** works in a trusted local Git repository with a commit. Select the committed files the agents may read and edit. The judge assigns a task graph, workers produce patches in separate worktrees, and a different member reviews each patch. A rejected task gets one revision. Successful patches are integrated and tested together. Review the results before choosing **Apply tested revision**.
- **Decision report** opens the rationale, task changes, peer reviews and test results. Run history persists locally in SQLite. A blocked run remains available for inspection.

## Models and execution

The default judge is `ollama/qwen3:4b`. The default members use `ollama/qwen3:4b-instruct` and `ollama/gemma4:e2b`. Select installed local models or configure an OpenAI, Anthropic or Google model. Hosted API keys use AC IDE’s secret storage. When a hosted seat participates, its provider receives relevant request, code and review context after confirmation.

High reasoning adds a critique and revision round, with tests and evidence requested from each member. The adapter requests native high effort or thinking when supported by the detected model. Run history records the requested controls. Reasoning summaries and verdicts are shown in the UI.

Coding mode requires Git and a running Linux Docker engine. Cache the project’s image locally before starting. The default is `docker pull node:22-alpine` and the test command is `npm test`. Choose **Sandbox settings** for another test image or command. Tests run in disposable containers without a host bind mount or network. The test process receives `AC_COUNCIL_FILES` as a JSON array of task paths; an empty array denotes integrated testing. Select up to 24 tracked text files totalling 48 KB. The coding worker edits the selected paths. It cannot add an unselected file.

## Publication scope

This directory contains the Council service, its Home controls and the integration script. The original Council additions use the 0BSD license. AC IDE, VSCodium, Electron, Chromium, icons and model weights have separate rights and licenses. The installed IDE retains its existing notices. Its asset provenance explicitly records unverified rights to the supplied AC logo; this source directory excludes that image and its derived icons. Obtain clearance or replace those assets before distributing the branded executable publicly.

