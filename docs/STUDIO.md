# AC Council

**Hackathon build (PS-AI-03):** Studio opens into the Clash of Clans **AI War Room**. The [War Room guide](../WAR-ROOM.md) covers the agents, modes, guardrails and live war coaching setup.

AC Council Studio opens a dedicated Council desktop window on Windows. AC IDE embeds the same task and review UI in Workspace Home. Both use the local Council service. The [handoff](../HANDOFF.md) records implementation and verification details.

## Install locally

Close Studio or AC IDE before integration. From the repository root, run the following with Python 3, replacing the example path with your executable. To bundle the pinned Codex and Gemini CLI packages, run `npm ci --prefix agents` first.

```powershell
py -3 integrate.py "C:\Apps\AC Council Studio\AC Council Studio.exe"
```

Launch the updated executable to open Studio. For an existing AC IDE installation, pass its `AC IDE.exe` to the same installer and use **AC IDE: Open AI Council** in the command palette.

To build a new Studio installation, supply a compatible AC IDE portable ZIP with an `AC IDE/` top-level directory and an output directory that does not yet exist. The build script extracts the shell, installs the Council extension and runs the integration step.

```powershell
py -3 build/build_studio.py "C:\Downloads\AC-IDE-Windows-x64.zip" "C:\Apps\AC Council Studio"
```

## Use the council

- **Debate a question** works in an empty window. Choose the three seats, enter a request and start. Members submit independent proposals, challenge each other’s assumptions and revise their recommendations. The judge scores correctness, feasibility, security, performance and complexity.
- **Build in this project** works in a trusted local Git repository with a commit. Select the committed files the agents may read and edit. The judge assigns a task graph, workers produce patches in separate worktrees, and a different member reviews each patch. A rejected task gets one revision. Successful patches are integrated and tested together. Review the results before choosing **Apply tested revision**.
- **Decision report** opens the rationale, task changes, peer reviews and test results. Run history persists locally in SQLite. A blocked run remains available for inspection.

## Models and execution

The default judge is `ollama/qwen3:4b`. The default members use `ollama/qwen3:4b-instruct` and `ollama/gemma4:e2b`. Select installed local models or configure an OpenAI, Anthropic or Google model. Hosted API keys use AC IDE’s secret storage. When a hosted seat participates, its provider receives relevant request, code and review context after confirmation.

High reasoning adds a critique and revision round, with tests and evidence requested from each member. The adapter requests native high effort or thinking when supported by the detected model. Run history records the requested controls. Reasoning summaries and verdicts are shown in the UI.

Project mode requires Git. **Sandbox** is the default test environment. It uses a running Linux Docker engine and a cached image. Run `docker pull node:22-alpine` for the default image. The default test command is `npm test`. Choose **Sandbox settings** for another image or command. The sandbox copies the worktree into a disposable container with networking disabled and no host bind mounts.

Choosing **Unrestricted** in the project composer saves that choice for the current workspace. The configured test command then runs directly in its Git worktree with your operating-system account’s permissions and environment.

Both modes pass `AC_COUNCIL_FILES` to the test process as a JSON array of task paths. An empty array denotes integrated testing. Select up to 24 tracked text files totalling 48 KB. The coding worker edits only the selected paths.

## Publication scope

This directory contains the Council service, its Home controls and the integration script. The original Council additions use the 0BSD license. AC IDE, VSCodium, Electron, Chromium, icons and model weights have separate rights and licenses. The installed IDE retains its existing notices. Its asset provenance explicitly records unverified rights to the supplied AC logo; this source directory excludes that image and its derived icons. Obtain clearance or replace those assets before distributing the branded executable publicly.

