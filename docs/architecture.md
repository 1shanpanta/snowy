# Architecture

snowy is an Electron app. One main process owns all state. Small renderer windows only draw it.

## Processes

| Part | Where | Job |
| --- | --- | --- |
| Main process | `src/main` | Holds the tab store, makes page views, runs the agent server. |
| Window UI | `src/renderer` | Draws the sidebar, toolbar, Home and files panel. Gets state from main. |
| Page views | one `WebContentsView` per tab | Show web pages. They have a sandbox and no preload, so a page cannot reach app IPC. An agent tab has one small preload, `agent-page.ts`. It turns off `window.print()` and gives the page nothing. |
| Cards | `prompt.html` | Floating windows that ask the user to allow something. |
| Command bar | `palette.html` | A small floating window for Cmd+K. |
| Address suggestions | `suggestions.html` | The list under the address field. It cannot take focus, so the keyboard stays in the field. One window is kept, and it gets its lines by message. |
| Pointer overlay | `overlay.html` | A click-through window that draws the agent cursor over the page. |
| Link address | `link-status.html` | A click-through window at the bottom left of the page. |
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
2. Main sends `AppState` to the window on a change (`emit()` in `src/main/index.ts`), at most once a frame (`per-frame.ts`).
3. The window sends small events back through the preload API (`window.snowy`).
4. Main checks the sender and the arguments of every event before it acts.

A page view covers the window UI below it. When the user hides the sidebar, main moves the page views and the pointer overlay to the left edge. The toolbar then shows the notices, the count of open questions and the Resume button.

A tab loads from the start of a new document in its main frame until the page stops loading (`navigation.ts`). A move inside a page, or a frame that loads late, starts no spinner. The history menu of Back and Forward is a native menu, because a page view would hide one that the window draws.

Chromium keeps one zoom for each host in a space, for agent tabs too, and Electron saves it in the space's session, so snowy saves none.

The address of a link under the mouse is in its own window for the same reason (`link-status.ts`). Only the page in front shows it, and an agent's own tab never does. It moves to the right while the pointer is at the bottom left. A link that gets the keyboard focus shows its address too.

A window that shows also brings its parent to the front, so the address comes up only while the main window has the focus, and goes on `blur`.

## Wallpaper and colors

The window draws one picture, and the sidebar and the toolbar are see-through tiles on it. A page view is a tile too: main places it with the same gaps as `styles.css` and gives it round corners while it is on screen.

A palette has four colors, and `colors.css` makes all others from them. It comes with a wallpaper, from a color scheme, or from the pixels of the user's picture. The lightness is fixed, so text stays readable on any picture. Main makes the copy of the user's picture with `sips`, a program of macOS.

## Full screen

A page that asks for full screen gets the whole window, and the window goes to full screen with it. `page-fullscreen.ts` remembers how the window was, and puts it back. The page leaves full screen when another tab, Home, Devices or an error takes its place, when the user takes the window out of full screen, and for Find, Point and the address field.

Page views have `disableHtmlFullscreenWindowResize`, so only snowy moves the window. It does so only for the page in front of a focused window, never for an agent tab, and not while an agent that has the tab runs a step. Every other page leaves full screen at once. snowy cannot refuse at the permission, because Chromium has told the page yes by then, and the page would stay stuck. A card for an agent floats over a full-screen window.

For 4 seconds, a line at the top names the site and says how to leave (`fullscreen-notice.ts`). Without it, a page could draw a false toolbar or a false macOS box. It shows only over a focused window, so it waits when another app is in front.

## Pop-ups

A pop-up of a user's page opens as a tab next to it. An agent tab opens none.

- A link opens like any other address, and an open tab of the same address is used again.
- Cmd+click and a middle click make a new tab behind, next to the opener, and the user stays on the page. It gets `focusOnNavigation: false`, so its load does not take the keyboard, and the toolbar's Back, Forward and Reload give the keyboard to the page in front. Cmd+click on a bookmark, on the new tab button and on Open in the Review queue also leaves the new tabs behind.
- An empty pop-up, a `blob:` page and a form with data keep the page Chromium made for them, so the opener can fill it and talk to it. Such a blank or `blob:` tab never sleeps and is not saved, because nothing can load it again.
- A mail or phone link asks before another app opens.

## History

Main keeps at most 5000 visits, one for each address in a space. The History view asks for the newest 100 of one space, and for 100 more at the end of the list. The visits are not part of `AppState`, and no agent tool reads them. A removal writes `history.json` at once. `history.json.bad` goes only when all history is cleared or a space is deleted. A tab that loads again after sleep or a restart keeps the time of its visit.

## Site button

The button in the address field gets its state from main (`site-info.ts`), from the page that Chromium committed and never from the field's text. It is gone for a page that did not load, on Home and Devices, and while the page moves to another site. A host that the user or snowy opened with an untrusted certificate shows as not trusted until quit, because Chromium keeps that yes.

A click opens a native menu, because a panel of the window would be behind the page. A change that takes back the camera, the microphone or the location reloads the pages of the site, because a running stream goes on until then. Delete cookies and data covers one space: the storage of the page's origin, and each cookie that its host receives, those of a parent domain too. It also ends every HTTP sign-in of the space, because Chromium cannot forget only one.

## HTTP sign-in

A site or a proxy that asks with HTTP 401 or 407 gets a card over the window (`sign-in.ts`). Only the page on screen of the user asks, and only for its own site. An agent tab, a background tab, a tab an agent can use and an image or frame of another site get no card, and the page shows the answer of the server. To sign in on a shared tab, take it over and reload. After a Cancel or three wrong answers, that server gets no more cards until the user loads the page again.

The answer goes to Chromium only, which keeps it for the session of the space until quit. So an agent tab of that space is then signed in too, as with a cookie.

## Screen sharing

A page that calls `getDisplayMedia` gets the question "record your screen", and then the picker of macOS 15. An agent tab, and a tab that an agent can use now, get neither: `permissions.ts` refuses the `display-capture` request before the picker.

A yes is not kept. An old `getUserMedia` call for the screen asks for the same permission and then captures with no picker. One yes answers one request: while the question is open, snowy refuses the next one.

A share that runs already goes on when the user shares the tab with an agent.

## Spare start page

Main loads one start page before the user asks for a new tab (`spare-tab.ts`). The next new tab in the space in front takes that page, so it does not wait for the site.

- The spare loads 1.5 seconds after the user last changed tab. With `--background`, none loads until the user opens a tab.
- It is no tab: the sidebar, the saved tabs, the history and the agents do not see it. It asks for no permission and makes no sound.
- It stays outside the window until a tab takes it, so its load cannot take the keyboard.
- It closes after 30 minutes, when its load fails, when the user changes space, and when a tab opens the site of the start page, because that can be a sign-in.
- It uses about 230 to 270 MB of memory while it waits.

## Sleeping tabs

A tab of the user sleeps after 10 idle minutes: its page closes and frees the memory. A tab with sound counts as in use, and a page with unsaved work stays awake. A page that got the screen, the camera or the microphone also stays awake, until it loads another page. Main keeps the page's history in memory, with the scroll positions and form text, and never writes it to disk. The tab wakes with that history. Chromium then loads the page from its cache, so it needs no network. Two wakes ask the server again: a localhost page, because it changes in development, and a tab that an agent reads.

## Closing and unsaved work

A close by the user runs the page's `beforeunload`, and a page that objects gets a box that names its site. A tab behind comes to the front for the box, and after Leave the user is back where they were. A reload, a step back or forward and an address of the user get the same box, and so does a page in front that moves by itself. A page that moves by itself behind another tab or in a window without focus, and a page that an agent moves, get no box: the page stays, and a notice says so. An agent that only waits for the user moves nothing. Chromium gives up on a page that hangs after one second, but not while a debugger is attached, so snowy closes such a tab itself after 1.5 seconds. An agent's tab and a sleeping tab close with no question.

Close Group, Delete space, Cmd+Q and the red window button ask their own question first. Only after a yes does snowy look for unsaved work, and if there is some, it asks a second time with the number of tabs. Only a close asks a page, so that look puts the tabs to sleep: a page that objects stays, and the others stay asleep if the user cancels. A logout or a kill signal asks nothing.

That look skips a tab with sound, a tab that a busy agent shares and a tab that records, so it does not end their work. It also skips a blank or `blob:` pop-up, which cannot load again. Unsaved work in those tabs is not counted. A close of one such tab does ask.

## Agent door

```
agent --(MCP stdio or shell)--> snowy command --(Unix socket)--> agent server in main
```

- The socket is `agent.sock` in the app data folder. The mode is 0600 and the folder is 0700.
- Messages are one JSON object per line. A line over 1 MB is refused.
- `snowy connect <client>` shows a card. After Allow, the client gets a 32-byte key. snowy stores only the SHA-256 hash. The key file is in `clients/<client>.key` with mode 0600. The grant lasts 12 hours. When the grant ends, its open connections close.
- A stop, for one agent or for all, is saved. It holds after a restart until the user presses Resume.
- A later connection sends `hello {client, key, session}`. The session id is optional. A connection takes one `hello`.
- A session sees only tabs it opened in its granted spaces, and tabs the user shared with its client.
- The menu of an agent tab has no Duplicate and no New Tab Below, so a tab of the user does not pass for one of the agent's. A duplicate of a shared tab is not shared.
- `console_log` and `network_log` give only what a page did while the client could use the tab. The logs stay in memory.
- The tabs a session opened and its write windows are its own. The grant, stop, revoke, shared tabs, site limits and denial cooldown belong to the client. The sessions of a client show one write card at a time for the same thing.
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
  CLI->>App: hello with client, key and session
  App-->>CLI: connected
```

## How an agent acts without taking focus

- An agent tab opens in the background. It stays in the window, parked off screen, because Chromium drops mouse input for a hidden view. A screenshot of it needs the window to draw a frame, so one pixel in the corner changes until the picture is there. After 10 seconds with no picture the call fails, and the tab is free again.
- snowy attaches the Chrome debugger only while one action runs. Then it detaches. A command with no answer after 30 seconds, or 5 minutes for input that can open a box in the page, fails the call, so a page in an endless loop does not hold the debugger.
- A page that does not respond to input gets a question in place of the page, only while its tab is in front: Wait, Reload or Close Tab. Wait asks again after 30 seconds. `reload()` does nothing to such a page, so Reload ends its process first.
- A view gets its size before it joins the window, so the page has it at load. An agent tab gets 1280x800. A tab of the user gets the page area.
- A parked view keeps its size. The page takes the size of the page area when the user opens the tab.
- The pointer overlay shows only when the user looks at an agent tab.
- An agent tab starts muted. The user can unmute it.
- A close hides the window while an agent is in use: connected, or a call in the last 10 minutes. snowy shows it again when it becomes the active app.
- A shared tab of the user has no background throttling while an agent that has it can use it.
- The `--background` flag starts the window with `showInactive()`. The window opens but does not become the front app. Use it for tests: `open -g -n -a Electron --args <repo> --background`.
- Floating cards use `showInactive()` too. They never take focus.

## Write control

Reading is free. A link that can carry what was read to another site asks first (see below). A click or type passes these checks in order:

```mermaid
flowchart TD
  C["click or type"] --> K{"Kill switch on?"}
  K -- yes --> R1["Refused"]
  K -- no --> G{"Guarded site?"}
  G -- no --> W1{"Window for this host open?"}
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
2. **Write gate** (`gate.ts`). The first write on a host shows a card. The user must press and hold for 600 ms. Then the agent may write on that exact host for 10 minutes. Every other host stays read-only until the user allows it too. Ports of localhost are one host. A deny blocks new questions for all ordinary hosts for 30 seconds.
3. **Guarded sites** (`sites.ts`). Instagram, TikTok, X, Meta, LinkedIn, Google account pages and Apple ID have their own gate for each site. A window on one site does not reach another.
4. **Pacer** (`pacer.ts`). A random pause before each write, and a limit for each minute. Normal sites: 0.3 to 0.9 s and 30 a minute. Guarded sites: 1.5 to 4 s and 8 a minute.

A write lands on the element the agent chose, or nowhere:

- A ref belongs to the page it was read from (`refs.ts`). After a load, a reload or a move to another site, the old ref is refused.
- Right before a click, snowy looks at the click point. It clicks only the element itself, something inside it, or its label. The error names what covers it.
- snowy records each write before it runs (`session.ts`). After a dropped connection, `action_status` with no ID tells the session what its last writes did.

`new_tab` and `navigate` show a card when the address has a query, a hash, a user name, a password or a path over 200 characters, and the agent has read something from another site. Pages on this machine are free. An allow covers that host for the session for 10 minutes, and a deny quiets all hosts for 30 seconds. An open write window covers links to its own host only, and a guarded site always asks.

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

A space is a profile. Each space has its own Electron session, named `persist:<space id>`. Cookies and logins never cross spaces, except when the user copies a space. The user makes, renames, copies and deletes spaces. Deleting one closes its tabs and clears its session data.

A copy gets the cookie, local storage and IndexedDB files of the first space. Each database is copied again until none of its files changed on the way. Cookies with no end date are only in memory, so they go through the cookie API. The new space appears when its files are ready, and no agent has access to it.

## History

Main keeps the pages the user visited in `history.json`, and Cmd+K and the address field search those of the space in front. A page is not recorded in an agent tab, or while an agent can use the tab. `historyUrl` in `shared/history.ts` keeps only http and https addresses, and drops one that holds a token or a return from a sign-in. No agent tool gives the history. Deleting a space removes its pages, and Go, Clear History removes all of them.

## Links from other apps

`electron-builder.yml` declares http, https and HTML files, so macOS offers snowy as a browser. macOS sends `open-url` or `open-file`, and main opens a tab in the space in front. A link that starts snowy waits until the window has loaded. Only http and https links and HTML files are taken.

## Files

`src/main/files.ts` lists and searches folders. A path must stay inside a chosen root. It checks `..` and symlinks.

- A row menu (`file-menu.ts`) gives Attach to agent, Add to Pull Request, Open in Cursor, Open repo on GitHub, Review video and Compare with.
- Add to Pull Request (`pull-request.ts`) shows for a picture or a video. It is enabled while the active tab is a github.com pull request. It sets the file on the input of the new comment form over CDP, and GitHub uploads it. It never submits the comment.
- Attach (`agent/attachments.ts`, `agent/attachment-files.ts`) shows a card. The agent then reads the file with `read_attachment` (UTF-8 text, 200 KB) or puts it in a file input with `upload_file`. Attachments stay in memory. They end on revoke, stop and the kill switch.
- `upload_file` is a write tool. It goes through the write gate and checks the file again before it moves.
- Drag-out (`file-drag.ts`) starts a native drag, so a page can take the file.
- The video viewer (`src/renderer/video.html`) plays one video or two side by side, with frame step and speed. It needs the built app: under `pnpm dev` Chromium blocks `file:` video on an http page.

## Downloads

`downloads.ts` watches every session. A finished download gives a toast with Show in Finder. An agent download goes to `Downloads/snowy/<client>`, and `last_download` returns its path. The right-click menu of a page (`page-menu.ts`) saves an image or video with a `.source.txt` file that names the page. The variable `SNOWY_DOWNLOADS_DIR` moves the root.

`download-list.ts` keeps the downloads of this run and sends them to the window on their own channel, at most 4 times a second. The window sends back an id and an action, never a path. Open shows a file in a tab only when a tab can show it and it runs no script. It shows every other file in Finder. The Dock icon shows the progress, and Cmd+Q asks while a download is running or paused. So does the close button, when no agent is in use. A retry of a download that cannot resume starts from the space's session, so it has no page, and it keeps the agent of the first try.

## Agent input and output

- **Screenshots.** `screenshot` with a `ref` or a selector scrolls to that element and clips the picture to it. With `save`, `server.ts` writes the picture to the agent's download folder, only when the reply is not hidden.
- **Inbox.** Cmd+Shift+S sends the active tab to an agent. Cmd+Shift+I starts inspect mode: the user picks an element and adds a note. The item goes to `agent/inbox.ts`, and the agent reads it with `inbox`. Inspect attaches the debugger, so it can clash with DevTools on the same tab.
- **Developer tools.** The View menu items act on the page on screen, never on the window UI, and do nothing under Home or Devices. The tools dock inside the page view, so they follow the tab, and a tab with open tools does not sleep. Agent calls work while they are open, with one limit: a click would land in the element picker. So Inspect Element does not start while an agent can use the tab, and an agent click first turns off a picker that is on. On an agent's tab, docked tools make its page narrower until they close. In development, snowy Developer Tools opens the tools of the window UI.
- **Questions.** `ask_user` puts a card on Home. `blocks.ts` splits its text into plain text, fenced code blocks and pipe tables, all shown as text. The card names a question and a block, and main builds the clipboard content. A table goes as tab-separated text and as HTML. The answer field is never copied.
- **Sign-in.** `wait_for_signin` shows "waiting on you" on Home until the page leaves the login screen or the user presses Continue. snowy never reads a password.
- **Take over.** Cmd+Shift+H, or the toolbar button, takes the tab on screen from the agents. Every tool call of every agent on that tab is then refused, reads too, and the page log records nothing of it. Only the user hands it back, or closes the tab. `request_human` waits for that. With instructions it puts a card on Home, and Open tab there takes the tab over.
- **Secrets.** `request_secret` shows a masked card. snowy types the value into the field. The value never returns to the agent, and `read_page` and `find` hide it.
- **Secret fields.** `agent/secret-fields.ts` finds filled password, one-time code and card fields by `type` and `autocomplete`. `read_page` and `find` give `[filled]`. `screenshot` looks in every frame before and after the capture and paints black boxes on the picture, so the page does not change.
- **Hidden text.** `agent/seen.ts` holds page scripts that run in an isolated world. Text counts as hidden when it is all but transparent, a few pixels small, cut away, off the page or off the window, or close to the colour of a plain background. When a rule is unsure, it counts as visible. An element with nothing hidden in it gives its own `innerText`. Only `get_page_text`, `read_page` and `find` run a script, never a click or an approval card.
- **Mentions.** `mention` puts a PR, task, report, repo or page on a board. Cmd+K, Open last, opens the newest. Pull requests also queue in the Review queue on Home. A mention is accepted only for a space in the agent's grant.
- **Activity.** `agent/action-log.ts` keeps one entry for each tool call, at most 1000, in memory only. Only the arguments on its allowlist are kept as they are, and a URL loses its query. Home shows the newest 50 and saves all of them as JSON.
- **Recipes.** A recipe is a file in `recipes/` in the app data folder. `recipe_step` shows progress on Home. A step with `stop` needs `ask_user` first, and the server refuses to jump past it.

## Local servers

A localhost tab shows its port, repo and branch. `local.ts` gets them from `lsof` and `git`. A right-click on a group header gives Close Group.

When only that group shows a server from a git repo, snowy asks before it closes the tabs. The default is Close Only. Close and Stop Server reads the listener of the port again. It sends SIGTERM only when the process belongs to the current user, runs from the same repo, and is not snowy or a parent of snowy. snowy never sends SIGKILL and never signals a process group. A notice says when the port still has a listener after 3 seconds.

## Recording

Record Tab (Cmd+Option+R) saves the active tab to `Recordings` in the downloads root. Main takes a frame with `capturePage` 8 times a second. A hidden window encodes the frames to H.264 with `VideoEncoder`, and `mp4.ts` writes the MP4 file. `MediaRecorder` also writes MP4, but AVFoundation reads a wrong duration from it. The limit is 120 seconds and 20 MB. The app sets `disable-backgrounding-occluded-windows`, or a covered window gives no frames.

## Devices

`src/main/devices` drives iOS simulators (`xcrun simctl` for list, boot and frames, `idb` for input) and Android emulators (`adb`). `FrameStream` asks for one frame at a time and backs off on errors. The panel streams frames only while it is open. An agent may use only a device the user opened in the panel. Each pair of agent and device has its own 10 minute window. The first use, a read too, shows a card.

## Build

`electron-vite` builds three targets. The main target has two entries: the app and the `snowy` command. The preload target has eight entries: window, prompt, overlay, palette, suggestions, recorder, agent page and link address. The renderer target has eight: window, prompt, overlay, palette, suggestions, video, recorder and link address.

`pnpm package` runs `electron-builder` and makes an unsigned arm64 dmg and zip in `dist/`. The `snowy` command in the package is at `Contents/Resources/app.asar/out/main/snowy.js`. File, Install snowy Command writes a shim to `~/.local/bin/snowy`. The shim runs the app's own Electron as Node, so the user needs no Node.

`pnpm perf` starts the built app five times and compares the median time of each step with `scripts/perf-budgets.json`.
