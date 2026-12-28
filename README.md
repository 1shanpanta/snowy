<div align="center">

<img src="assets/icon-512.png" alt="snowy" width="128" height="128">

# snowy

**A keyboard-first browser for macOS that coding agents can drive without taking your focus.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platform: macOS](https://img.shields.io/badge/platform-macOS-lightgrey.svg)
![Electron 45](https://img.shields.io/badge/electron-45-47848f.svg)

[Run it](#run-it) · [Connect an agent](#connect-an-agent) · [Safety](#safety) · [Docs](#docs)

</div>

---

Claude Code, Codex, Gemini CLI and opencode can open tabs, read pages, click and type in snowy.
They work in background tabs, so your window stays where it is.

> Status: early. Download the signed app for Apple silicon from [the latest release](https://github.com/1shanpanta/snowy/releases/latest).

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
| **Spaces** | Make your own: work, personal, a side project. Each keeps its own logins and cookies. Copy a space to start a second one with the same logins. |
| **Vertical tabs** | One sidebar for every space and group. Tabs sleep after 10 idle minutes and wake where you left them. Reopen the last 5 closed tabs. A page with unsaved work asks before its tab, its group or snowy closes. Drag a tab to change the order. Right-click a tab to pin it as an icon at the top of its space, duplicate, mute or reload it, copy its address, or close the others or the ones below. Cmd+W does not close a pinned tab. Middle-click a tab to close it, and double-click the empty part of the list to open one. Cmd+click or middle click opens a link in a tab behind the page. Cmd+Enter opens the typed address in a new tab. Cmd+1 to Cmd+9 and Ctrl+Tab go through the tabs of the space. Ctrl+Cmd+S hides the sidebar, and the page takes the whole width. |
| **Wallpaper and colors** | Pick one of six wallpapers or your own picture. The colors come from the picture, or from Nord, Catppuccin, Tokyo Night, Gruvbox, Rosé Pine, Everforest or Dracula. |
| **Command bar** | Cmd+K to search, open a tab, go back to a page you visited in this space, run a command, or use a bang: `!gh` `!yt` `!g` `!w` `!mdn` `!npm`. |
| **Address suggestions** | As you type in the address field or on Home, a list offers the open tabs, bookmarks and visited pages of the space. Arrows pick a line, Enter opens it, Cmd+click opens it in a new tab, Esc closes the list. |
| **History** | Cmd+Y lists the visited pages of the space by day, with a search. Remove one page, or clear the last hour, today or all of this space. Go, Clear History removes the visited pages of all spaces. |
| **Find in page** | Cmd+F searches the page. Enter or Cmd+G goes to the next match, and Shift goes back. |
| **Loading and history** | A tab shows a spinner while its page loads. Stop it with the X button or Cmd+. Right-click or hold Back or Forward to see the pages on that side. |
| **Full screen** | The full screen button of a video fills the screen with the video alone. A line names the site for a moment. Esc goes back. |
| **Zoom** | Cmd+Plus and Cmd+- zoom a page from 25% to 500%, and each site keeps its level. Away from 100%, the address field shows the level. Click it or press Cmd+0 for the actual size. |
| **Link address** | Point at a link, or move to it with Tab, to see where it goes, at the bottom left of the page. |
| **Developer tools** | Cmd+Option+I opens them beside the page. Cmd+Option+C inspects an element, and Cmd+Option+J opens the console. |
| **Default browser** | snowy, Set as Default Browser. Links and HTML files from other apps then open in the space in front. Only the packaged app can do it. |
| **Right-click** | Open or copy a link. Copy or search the selected text. Fix a spelling mistake. Copy or save an image. Elsewhere on a page: Back, Forward and Reload. |
| **Print** | Cmd+P prints the page. To get a PDF, choose Save as PDF in the print window. |
| **Site button** | The address field shows a lock, Not secure or Not trusted. Click it to change what you allowed the site, or to delete its cookies and data. |
| **Open and save** | Cmd+O opens files in tabs. Cmd+S saves the page, or the PDF or image on screen. Option+Cmd+U shows the source in a new tab. |
| **Frozen pages** | When a page stops responding, snowy asks: wait, reload it or close the tab. |
| **Screen sharing** | A video call can share your screen or a window. snowy asks each time. A page that uses `getDisplayMedia` then lets you pick in the macOS window, on macOS 15 or later. A page that uses the old desktop call gets the whole screen after your Allow. An agent cannot start a share. |
| **Bookmarks** | The star in the address field, or Cmd+D, bookmarks the page. Press it again to remove the bookmark. Import from Chrome, Brave, Edge or Comet, or from an HTML export (Safari, Firefox and Arc write one). Browse by folder in the sidebar, or search in Cmd+K. Point at a row to edit or delete it. |
| **Files panel** | Browse and search folders. Open a file in a tab. Show it in Finder. Attach a file to an agent, drag it into a page, add a picture or video to a GitHub pull request comment, open a folder in Cursor or on GitHub, review a video. |
| **Home** | See each agent, what it does now, and the questions it asks you. Stop, revoke or add a space for any agent. See what agents did, and save it as JSON. A review queue holds the pull requests agents made. |
| **Send to agent** | Cmd+Shift+S sends a tab. Cmd+Shift+I picks an element and adds a note. |
| **Take over** | Cmd+Shift+H takes a tab from the agents, and hands it back. An agent can ask you to do one step in a tab. |
| **Sign-in and secrets** | An agent waits while you sign in. It asks for an API key in a masked card, and never sees the value. |
| **Screenshots** | An agent takes a picture of the window or of one element, and can save it for a before and after pair. |
| **Downloads** | A toast for each download, and a list in the sidebar (Option+Cmd+L) with progress, Pause, Cancel, Retry and Show in Finder. Agent downloads go to a folder for each agent. Right-click an image or video to save it. |
| **HTTP sign-in** | A site that asks for a name and a password through the browser, such as a staging site or a router, gets a sign-in card. An agent never sees what you type. |
| **Recording** | Cmd+Option+R records the active tab to a small MP4 file. |
| **Devices** | Show iOS simulators and Android emulators in the window. An agent can use one after you open it. |
| **Recipes** | Save the steps of a console task. The agent reports each step and stops before a risky one. |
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
| `pnpm perf` | Time the main steps against `scripts/perf-budgets.json`. Run `pnpm build` first. |
| `pnpm package` | Build an unsigned arm64 `.dmg` and `.zip` in `dist/` |

## Connect an agent

1. Start snowy.
2. Install the command: File, Install snowy Command. It writes `~/.local/bin/snowy`. A developer can run `pnpm build && pnpm add --global .` instead.
3. Run `snowy connect claude-code`. A card appears in snowy.
4. Press Allow. The grant lasts 12 hours.
5. Give your agent the MCP command:

```sh
claude mcp add snowy -- snowy mcp --client claude-code
```

An agent can also call a tool from the shell:

```sh
snowy list_tabs --client claude-code
snowy new_tab profile=personal url=https://example.com --client claude-code
```

Each session of an agent has its own tabs and approvals. Set the session with `--session <id>` or `SNOWY_SESSION`. Without them, each `snowy mcp` process is one session. A shell call uses `CLAUDE_CODE_SESSION_ID` and `CODEX_THREAD_ID`, and calls with neither share one session.

Run `snowy tools` for the full list. To remove access, run `snowy revoke <client>` or press Revoke on Home.

To start snowy without taking your focus, add `--background` to the launch arguments.

If you close the window while an agent is in use, snowy hides and the agent keeps working. Open snowy again to show the window.

## Updates

The installed app asks GitHub for the latest release every 6 hours. The request goes to `api.github.com` with the user agent `snowy` and carries no other data. When a newer version exists, an Update available button shows in the sidebar. It opens the release page, where you download the new dmg and drag it over the old app. snowy never installs an update by itself. Set `SNOWY_NO_UPDATE_CHECK=1` to turn the check off.

## Safety

- An agent session sees only the tabs it opened, and the tabs you share with that agent. Right-click a tab to share it. A shared tab runs at full speed while the agent can use it.
- The first click or type on a site needs a press and hold. It then lasts 10 minutes, for that site only. Stop All Agents (Cmd+Shift+.) ends it at once.
- A link that can carry what an agent read to another site asks you first.
- snowy asks you before an agent opens or reads a bank, payment, health, government or password manager site. The list of these sites is not complete.
- Instagram, TikTok, X, Meta, LinkedIn, Google account pages and Apple ID need their own approval. One approval covers that site for up to 10 minutes.
- A page can hide an order for an agent in text you cannot see. `get_page_text` leaves such text out unless the agent asks for it, and `read_page` and `find` mark hidden buttons, links and headings. This does not find everything: for example, text behind another element or faint text in a picture passes. The approval before a click or type is what protects you.
- Clicks and typing get a random pause and a limit per minute for each site.
- Cmd+Q asks first when an agent used snowy in the last 5 minutes.
- `https://localhost` opens with a self-signed certificate. For a `.test`, `.local` or private network host, snowy asks you once for each space until you quit. An agent cannot allow it. Every public site needs a valid certificate.
- snowy sends the plain Electron user agent. It does not pretend to be Chrome.
- An agent reads a filled password, one-time code or card field as `[filled]`, and it is black in a screenshot. snowy finds them by the field type and `autocomplete`, so it misses a field that sets neither.

## Docs

- [Architecture](docs/architecture.md): processes, the agent door, write control, with diagrams
- [Components](docs/components.md): files, tools and keys
- [Data model](docs/data-model.md): state in memory and files on disk
- [Decisions](docs/decisions.md): what we chose, and what we changed
- [Contributing](CONTRIBUTING.md)
- [Security](SECURITY.md)

## License

[MIT](LICENSE)
