# Coding workspace design QA

## Reference

The source was the running Codex-mode window from the installed OpenAI.Codex 26.1123.13983.0 Windows package. The mode selector reported Codex. The window measured 1920 × 1080 physical pixels at 125% scaling, equivalent to 1536 × 864 CSS pixels. Window control bounds and surface colors were read locally. The reference conversation and its contents are private; the visual evidence here shows a disposable Council test project.

## Comparison

[Native Studio window](docs/media/council-coding-workspace-window.png) · [Council workspace crop](docs/media/council-coding-workspace.png)

The full Studio screenshot is 1805 × 1083 physical pixels. The embedded Council workspace is 1805 × 974 physical pixels, or 1444 × 779.2 CSS pixels at 125% scaling. The screens have different window dimensions and show different projects. The comparison checks layout geometry, roles and surface colors. It does not establish screenshot pixel identity.

| Region | Earlier issue | Implemented and verified |
|---|---|---|
| Navigation | One sidebar combined tools, projects and search. | A 52 CSS pixel activity rail precedes a 288 pixel project sidebar. The content starts at x=340 CSS pixels. The mode menu and search share a row. |
| Surfaces | The default grayscale palette differed from the running installation. | The dark workspace uses a black task surface, #101010 chrome, #232323 selection and #221e21 composer. The light theme was checked separately. |
| Task tools | The task view had no code-review destination. | The rail and header open Changes. At the measured width the pane occupies 505.4 CSS pixels on the right. The composer remains in the middle column. |
| Project state | The opening screen emphasized creating a new conversation. A Windows child process could also lose an empty Git environment value and fail to recognize a real repository. | A project can restore its saved task, display its actual branch, and reopen with working Git discovery. Explicitly choosing New task remains available. |
| Narrow layouts | The new rail and review panel could compete with the task at small sizes. | At 360, 768 and 1444 CSS pixels the document showed zero horizontal overflow. Search, workspace switcher, project disclosure, review open/close and draft entry worked. The responsive checks recorded no page errors or console errors. |

The native verification used the fixture branch feature/review-gate with one modified tracked source file and one untracked test. Working tree listed two files and displayed their unified diff. Task changes displayed the single patch saved in the selected run. Refresh, focus return after closing, and the settings dialog were verified. The saved conversation was test data; no provider inference was needed.

Council preserves its project-specific model seats, debate rounds and decision report. The outer window is still an AC IDE workbench. Reference cloud destinations are represented only where Council has a corresponding local capability.

Final result: passed
