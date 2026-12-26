# Decisions

A decision stays here until it changes. A change adds one line that says what changed and why. Never delete an old line.

## Frozen

| Decision | Why |
| --- | --- |
| Agents work in background tabs and never take focus. | This is the main goal of snowy. |
| An agent sees only tabs it opened and tabs the user shared. | A leaked key must not expose the user's tabs. |
| No agent reads a page source, also in a shared tab. | A source shows the values of hidden and secret fields, and snowy cannot black them out there. |
| The first click or type needs a press and hold. It then lasts 10 minutes. | One approval for each task window is enough. An approval for each click is too slow. |
| Guarded sites need their own approval. It covers that site for up to 10 minutes. | These sites ban accounts for automated actions. |
| Clicks and typing get a random pause and a per-minute limit. | It lowers the ban risk and the damage of a loop. |
| snowy sends the plain Electron user agent. | Google sign-in works with it. A fake Chrome agent is blocked. |
| The app has one dark theme. | Less to build and test. |
| Spaces are made by the user and saved on disk. | A fixed list does not fit every user. |
| The app is macOS only. | The first user is on a Mac. |
| The license is MIT. | It is simple, and it allows any use. |
| Agent tabs start muted. | An agent must not make sound the user did not ask for. |
| Tabs are saved and restored asleep. An agent tab is never saved. | A restart must not load every page, and an agent tab belongs to a task that ended. |
| The downloads list holds only the current run and is not saved. | The files stay in their folders. A saved list would keep file names on disk and would point to files that moved. |
| Open in the downloads list never runs a file. An HTML or SVG file is shown in Finder. | The file came from the web, and a script in a local file can read other local files. |
| A tab sent to an agent does not share the tab. Access stays by space. | A send must not widen what the agent can see. |
| A mention is accepted only for a space in the agent's grant. | An agent must not open a page in a space it cannot read. |
| Recipe steps count from 1. A step with `stop` needs a question first. | The user decides before a risky step. |
| An agent uses a device only after the user opens it in the Devices panel. Each pair of agent and device has its own window. | A tab approval must not give control of a phone. |
| An agent file upload needs an attached file and a write approval. | The agent never reads a path of its own choice. |
| Open in Cursor shows for every folder, not only a repo. | The menu stays the same for every row. |
| Tests start the app with `--background`. | A new window takes the front app otherwise. |
| The package is arm64 only. Add `x64` to `mac.target` for Intel. | The first user has an Apple chip. |
| `pnpm package` builds an unsigned app. A release is signed and notarized with the options in `electron-builder.yml`. | A developer needs no certificate to build. macOS opens a release without a warning. |
| The `snowy` shim runs the app's Electron as Node. | The user needs no Node. |
| The record key is Cmd+Option+R. | Cmd+Shift+R is Force Reload. |

## Changed

| Change | Why |
| --- | --- |
| No 50-action cap for each write window. | Not wanted. The per-minute limit stays. |
| No action log. | It was not needed. |
| No scheduled agent runs. | Not wanted. |
| No continuous integration in the repo. | Not needed. The checks in CONTRIBUTING.md run on the developer's machine. |
| No release workflow. | There is no CI. `pnpm package` builds on the developer's machine. |
| An approval on a guarded site covers that site for up to 10 minutes, not one write. | The documents said one approval for each write, but the app never did that. The app stays as it is. |
| A recording is an MP4 with H.264, not a WebM. | Finder shows no preview of a WebM, and QuickTime cannot play it. |
| `new_tab` and `navigate` ask before a link with data goes to a site the agent did not read it from. | A page can trick an agent into sending what it read elsewhere. |
| Home shows a log of what each agent did. It replaces "No action log". The log stays in memory. | After a mistake the user needs to see what the agent did and whether they allowed it. |
| A write approval covers the exact host of that page, not every ordinary site. | A tricked agent with a window for localhost could type into a webmail that it opened next. |
| `https://localhost` opens with any certificate. A `.test`, `.local` or private network host asks the user once for each space, and a yes lasts until quit. | Local servers sign their own certificates, and a page that does not open is of no use. A saved list of hosts was not needed. |
| A tab an agent can use gets no HTTP sign-in card. | An agent can move that tab, and nothing an agent does may open a window. The user takes the tab over to sign in. |
| An agent gets no page of a bank, payment, health, government or password manager site until the user approves that site. | Agent tabs use the user's cookies, so an agent could read the user's accounts without a question. |
| `get_page_text` gives only the text a person can see, and `read_page` and `find` mark an element that a person cannot see. | A page can hold a false order for the agent in text that no person sees. The text stays readable, because normal pages hide text for screen readers, hover and scroll. |
| `read_page` and `find` give one line for each element, and they and `get_page_text` give a long result in pages. | A long page was cut without a word, and nothing past the first 400 elements could be found. |
| A filled password, one-time code or card field reads as `[filled]` and is black in a screenshot, also when the agent or the user did not type it through snowy. | The agent does not need the value, and it must not reach the model. |
| The user can copy a space with its logins. An agent cannot. | Two agents in one space share carts, drafts and the chosen account, and a new space needs every sign-in again. |
| `screenshot` takes only a simple CSS selector. | A free selector such as `[value^="a"]` or `:has()` reads hidden values letter by letter. |
| The user can take over a tab. No agent can read or act on it until the user hands it back. | Before, only Stop kept an agent off a tab, and it cut the agent and dropped its questions. |
| snowy loads one start page before the user opens a new tab. | The site needs about 0.7 seconds, and over 2 seconds the first time. The cost is about 250 MB of memory and one load of the site that the user may not use. |
| A link from another app opens in the space in front, with no question. | It is the space the user works in, and a card for each link is too slow. |
| snowy keeps a history of the pages the user visits, and only Cmd+K reads it. A page an agent can use is not recorded. | A person must find a page again after a restart, and the history must not reach an agent. |
| The window shows its own wallpaper, not the blur of macOS. The Glass look still has the blur. | The user picks how the browser looks, and macOS must not blur the desktop behind a picture that covers it. |
| The approval cards do not take the user's colors. | A card must always look the same, so the user knows it. |
| An agent tab has one preload, which only turns off `window.print()`. No other page view has a preload. | A page in an agent tab could open the print window of macOS over the user's work, and Electron has no switch for it. |
| The address field and the search field of Home read the history too. It replaces "only Cmd+K reads it". The list stays in the app, and no agent gets it. | Every browser offers visited pages while the user types an address. |
| The History view in the sidebar reads the history too, not only Cmd+K. No agent can read it. | A person must see the pages by day, and remove one page or the last hour. |
