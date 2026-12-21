# snowy

A keyboard-first desktop browser for macOS with vertical tabs and a built-in agent door.
Any coding agent can drive it: Claude Code, Codex, Gemini CLI, opencode.
The agent works in background tabs, so it never takes your focus.

Status: early. It runs, and it is not packaged or released.

## What it does

- **Spaces.** You make your own spaces, for example work, personal or a side project. Each space keeps its own logins and cookies. Double-click a name to rename it. Right-click it to delete it.
- **Vertical tabs.** One sidebar holds every space, group and tab. Tabs sleep after 10 idle minutes. The last 5 closed tabs of a space can be reopened.
- **Command bar.** Press Cmd+K to search, open a tab, run a command, or use a bang: `!gh`, `!yt`, `!g`, `!w`, `!mdn`, `!npm`.
- **Files panel.** Browse folders, search them, open a file in a tab, and show it in Finder.
- **Home.** Shows the agents that have access, what each one does now, and the questions they ask you. Each agent has a Stop button.
- **Agent door.** A `snowy` command and a stdio MCP server. Both use one private socket.
- **Control.** You approve each agent once. A click or type needs a press-and-hold approval. A kill switch stops every agent at once.

## Run it

You need macOS, Node and pnpm 11.

```sh
pnpm install
pnpm dev
```

Other commands:

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

`pnpm build` also builds the `snowy` command at `out/main/snowy.js`.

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
- The first click or type needs a press-and-hold approval. It then lasts 10 minutes. Stop All Agents (Cmd+Shift+.) ends it at once.
- Instagram, TikTok, X, Meta, LinkedIn, Google account pages and Apple ID need their own approval for each write.
- Clicks and typing get a random pause and a limit per minute for each site.
- snowy sends the plain Electron user agent. It does not pretend to be Chrome.

## Docs

- [Architecture](docs/architecture.md)
- [Components](docs/components.md)
- [Data model](docs/data-model.md)
- [Contributing](CONTRIBUTING.md)

## Stack

Electron 45, React 19, TypeScript, electron-vite, vitest.
