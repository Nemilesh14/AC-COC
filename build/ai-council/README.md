# AI Council project-run extension

This extension provides the editor-based coding workflow and loopback API. The desktop War Room runs its own service. Its setup instructions are in the [project README](https://github.com/logeswar589/AC-COC#run-it).

Install the VSIX using **Extensions → … → Install from VSIX**, open a single trusted Git repository with an initial commit, and run **AI Council: Open Council** from the command palette. The extension opens an editor tab in the desktop IDE.

## First run

1. Start Ollama with an installed chat model, or save a hosted credential using **API keys**. Keys use the editor’s SecretStorage.
2. Use **Choose models** to bind the judge and both members to `provider/model` values. The supported providers are `ollama`, `openai`, `anthropic` and `google`. **Test judge** sends a real connection check.
3. Start Docker with Linux containers and cache the test image locally. The defaults are `docker pull node:22-alpine` and `npm test`. Set `aiCouncil.testImage` and `aiCouncil.testCommand` for your repository. Packages and build tools needed by tests must already exist in the image or checkout.
4. Enter a request, select the tracked text files agents may read and edit, and confirm the provider lineup. The model context comes from the starting Git commit. Hosted seats receive that context, along with the relevant peer proposals, patches and test output.
5. Inspect the proposals, critiques, ruling, task patches, peer reviews and test output. **Open decision report** opens the record as Markdown. **Apply tested change** fast-forwards the original branch only after explicit confirmation and successful integration tests.

## Execution and storage

Members propose independently, exchange critiques, and submit anonymized proposals to the judge. The judge scores five criteria, assigns a dependency graph and defines each task’s allowed files. Ready tasks run in separate Git worktrees. The other member reviews the exact patch. One revision is attempted on a failed test or rejected review. Approved patches are integrated and the suite runs again. Tests run in temporary network-disabled containers without host bind mounts. Workers edit only selected, tracked regular files. Hidden paths and binary inputs are excluded; selected text is limited to 48 KB.

The Node extension host must provide `node:sqlite`. The extension stores runs and ordered evidence in SQLite in the editor’s global storage directory, with run worktrees alongside it. Blocked and interrupted runs stay available for inspection. Start a new run to retry. Keep the original branch clean when applying.

## Local API

With the council panel open, **Local API** copies the loopback base URL (ending in `/v1`) and its per-session bearer token. Send `Authorization: Bearer <token>`. The API works against the repository open in the panel. Treat the token as a credential that can initiate model calls.

- `GET /seats` returns the configured models. `GET /runs` lists saved runs.
- `POST /runs` accepts `{"request":"Fix the failing addition test","files":["src/add.js"]}` and returns the new run ID.
- `GET /runs/{id}` returns the run state. Append `/debate`, `/decisions`, `/tasks`, `/attempts`, `/reviews`, `/integrations` or `/trace` to retrieve recorded evidence.
- `GET /runs/{id}/events` streams server-sent events and supports `Last-Event-ID`.

Build from this directory with `npx @vscode/vsce package --no-dependencies --allow-missing-repository`. The extension uses Node built-ins and the editor API.
