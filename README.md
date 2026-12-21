<div align="center">

<img src="assets/icon-512.png" alt="snowy" width="128" height="128">

# snowy

**A keyboard-first browser for macOS that coding agents can drive without taking your focus.**

[![CI](https://github.com/1shanpanta/snowy/actions/workflows/ci.yml/badge.svg)](https://github.com/1shanpanta/snowy/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platform: macOS](https://img.shields.io/badge/platform-macOS-lightgrey.svg)
![Electron 45](https://img.shields.io/badge/electron-45-47848f.svg)

[Run it](#run-it) · [Connect an agent](#connect-an-agent) · [Safety](#safety) · [Docs](#docs)

</div>

---

Claude Code, Codex, Gemini CLI and opencode can open tabs, read pages, click and type in snowy.
They work in background tabs, so your window stays where it is.

> Status: early. It runs. It is not packaged or released.

```mermaid
flowchart LR
  A["Coding agent"] -- "MCP or shell" --> C["snowy command"]
  C -- "private socket" --> S["snowy app"]
  S --> T["Background tabs"]
  S -- "approval card" --> U(("You"))
```

## Features

| | |
| --- | --- |
| **Spaces** | Make your own: work, personal, a side project. Each keeps its own logins and cookies. |
| **Vertical tabs** | One sidebar for every space and group. Tabs sleep after 10 idle minutes. Reopen the last 5 closed tabs. |
| **Command bar** | Cmd+K to search, open a tab, run a command, or use a bang: `!gh` `!yt` `!g` `!w` `!mdn` `!npm`. |
| **Files panel** | Browse and search folders. Open a file in a tab. Show it in Finder. |
| **Home** | See each agent, what it does now, and the questions it asks you. Stop any agent with one click. |
| **Agent door** | A `snowy` command and a stdio MCP server, both on one private socket. |
| **Control** | Approve each agent once. Approve writes with a press and hold. Stop every agent with one key. |

## Run it

You need macOS, Node and pnpm 11.

```sh
pnpm install
pnpm dev
```

| Command | Job |
| --- | --- |
| `pnpm typecheck` | Check types |
| `pnpm lint` | Lint |
| `pnpm test` | Run the tests |
| `pnpm build` | Build the app and the `snowy` command at `out/main/snowy.js` |

## Connect an agent

1. Start snowy.
2. Run `node out/main/snowy.js connect claude-code`. A card appears in snowy.
3. Press Allow. The grant lasts 12 hours.
4. Give your agent the MCP command:

```sh
claude mcp add snowy -- node /path/to/snowy/out/main/snowy.js mcp --client claude-code
```

An agent can also call a tool from the shell:

```sh
node out/main/snowy.js list_tabs --client claude-code
node out/main/snowy.js new_tab profile=personal url=https://example.com --client claude-code
```

Run `node out/main/snowy.js tools` for the full list. To remove access, run `snowy revoke <client>`.

## Safety

- An agent sees only the tabs it opened, and the tabs you share with it. Right-click a tab to share it.
- The first click or type needs a press and hold. It then lasts 10 minutes. Stop All Agents (Cmd+Shift+.) ends it at once.
- Instagram, TikTok, X, Meta, LinkedIn, Google account pages and Apple ID need their own approval for each write.
- Clicks and typing get a random pause and a limit per minute for each site.
- snowy sends the plain Electron user agent. It does not pretend to be Chrome.

## Docs

- [Architecture](docs/architecture.md): processes, the agent door, write control, with diagrams
- [Components](docs/components.md): files, tools and keys
- [Data model](docs/data-model.md): state in memory and files on disk
- [Contributing](CONTRIBUTING.md)
- [Security](SECURITY.md)

## License

[MIT](LICENSE)
