# Architecture

snowy is an Electron app. One main process owns all state. Small renderer windows only draw it.

## Processes

| Part | Where | Job |
| --- | --- | --- |
| Main process | `src/main` | Holds the tab store, makes page views, runs the agent server. |
| Window UI | `src/renderer` | Draws the sidebar, toolbar, Home and files panel. Gets state from main. |
| Page views | one `WebContentsView` per tab | Show web pages. They have a sandbox and no preload, so a page cannot reach app IPC. |
| Cards | `prompt.html` | Floating windows that ask the user to allow something. |
| Command bar | `palette.html` | A small floating window for Cmd+K. |
| Pointer overlay | `overlay.html` | A click-through window that draws the agent cursor over the page. |
| `snowy` command | `src/cli` | A thin client of the agent server. Also serves stdio MCP (`src/mcp`). |

```mermaid
flowchart LR
  subgraph Agents
    A1["Claude Code"]
    A2["Codex"]
    A3["Gemini CLI"]
  end
  subgraph Clients
    CLI["snowy command"]
    MCP["snowy mcp (stdio)"]
  end
  subgraph Main["Main process"]
    SRV["Agent server"]
    STORE["Tab store"]
    VIEWS["Page views"]
  end
  UI["Window UI"]
  CARD["Approval cards"]
  OVER["Pointer overlay"]

  A1 --> MCP
  A2 --> CLI
  A3 --> MCP
  CLI -- "Unix socket" --> SRV
  MCP -- "Unix socket" --> SRV
  SRV --> STORE
  SRV --> VIEWS
  SRV --> CARD
  SRV --> OVER
  STORE -- "AppState" --> UI
  UI -- "events" --> STORE
  VIEWS -. "web pages" .- STORE
```

## State flow

1. Main holds the state in `TabStore` (`src/main/store.ts`). It has no Electron imports, so tests run it alone.
2. Main sends `AppState` to the window on every change (`emit()` in `src/main/index.ts`).
3. The window sends small events back through the preload API (`window.snowy`).
4. Main checks the sender and the arguments of every event before it acts.

## Agent door

```
agent --(MCP stdio or shell)--> snowy command --(Unix socket)--> agent server in main
```

- The socket is `agent.sock` in the app data folder. The mode is 0600 and the folder is 0700.
- Messages are one JSON object per line. A line over 1 MB is refused.
- `snowy connect <client>` shows a card. After Allow, the client gets a 32-byte key. snowy stores only the SHA-256 hash. The key file is in `clients/<client>.key` with mode 0600. The grant lasts 12 hours.
- A later connection sends `hello {client, key}`.
- An agent sees only tabs it opened in its granted spaces, and tabs the user shared with it.
- The tools are in `src/shared/tools.ts`. Each call goes through `callTool` in `src/main/agent/tools.ts`.

### Pairing

```mermaid
sequenceDiagram
  participant Agent
  participant CLI as snowy command
  participant App as snowy app
  participant User

  Agent->>CLI: snowy connect claude-code
  CLI->>App: connect request
  App->>User: floating card, no focus change
  User->>App: Allow
  App-->>CLI: 32 byte key (hash stored, 12 hours)
  CLI-->>CLI: write clients/claude-code.key
  Agent->>CLI: snowy mcp --client claude-code
  CLI->>App: hello with client and key
  App-->>CLI: connected
```

## How an agent acts without taking focus

- An agent tab opens in the background. It stays in the window, parked off screen, because Chromium drops mouse input for a hidden view.
- snowy attaches the Chrome debugger only while one action runs. Then it detaches.
- A parked tab that reports a width under 100 pixels gets a 1280x800 viewport for the action.
- The pointer overlay shows only when the user looks at an agent tab.

## Write control

Reading is free. A click or type passes these checks in order:

```mermaid
flowchart TD
  C["click or type"] --> K{"Kill switch on?"}
  K -- yes --> R1["Refused"]
  K -- no --> G{"Guarded site?"}
  G -- no --> W1{"10 minute window open?"}
  G -- yes --> W2{"Window for this site open?"}
  W1 -- no --> H["Card: press and hold 600 ms"]
  W2 -- no --> H
  H -- deny --> R2["Refused, 30 s quiet"]
  H -- allow --> P
  W1 -- yes --> P["Random pause"]
  W2 -- yes --> P
  P --> L{"Under the per minute limit?"}
  L -- no --> R3["Error: wait N seconds"]
  L -- yes --> D["Action runs"]
```

1. **Kill switch.** When on, the server refuses everything except revoke.
2. **Write gate** (`gate.ts`). The first write shows a card. The user must press and hold for 600 ms. Then the agent may write for 10 minutes. A deny blocks new questions for 30 seconds.
3. **Guarded sites** (`sites.ts`). Instagram, TikTok, X, Meta, LinkedIn, Google account pages and Apple ID have their own gate for each site. A window on one site does not reach another.
4. **Pacer** (`pacer.ts`). A random pause before each write, and a limit for each minute. Normal sites: 0.3 to 0.9 s and 30 a minute. Guarded sites: 1.5 to 4 s and 8 a minute.

## Spaces

```mermaid
flowchart LR
  subgraph Window["snowy window"]
    S1["Space: Work"]
    S2["Space: Personal"]
    S3["Space: your own"]
  end
  S1 --> P1[("persist:work")]
  S2 --> P2[("persist:personal")]
  S3 --> P3[("persist:your-own")]
```

A space is a profile. Each space has its own Electron session, named `persist:<space id>`. Cookies and logins never cross spaces. The user makes, renames and deletes spaces. Deleting one closes its tabs and clears its session data.

## Files

`src/main/files.ts` lists and searches folders. A path must stay inside a chosen root. It checks `..` and symlinks.

## Build

`electron-vite` builds three targets. The main target has two entries: the app and the `snowy` command. The preload and renderer targets each have four entries: window, prompt, overlay and palette.
