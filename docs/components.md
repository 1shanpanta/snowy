# Components

## Main process

| File | Job |
| --- | --- |
| `src/main/index.ts` | App start, window, page views, menu, IPC, wiring. |
| `src/main/store.ts` | Tab, group and space model. No Electron. |
| `src/main/spaces.ts` | Reads `spaces.json`. Gives the default space. |
| `src/main/copy-space.ts` | Copies the logins of one space to a new one. |
| `src/main/files.ts` | Folder listing and search, with the root check. |
| `src/main/prompt.ts` | Shows a card and waits for the answer. |
| `src/main/palette.ts` | The Cmd+K window. |
| `src/main/suggestions.ts` | The window of the list under the address field, its place and its messages. |
| `src/main/overlay.ts` | The agent pointer window. |
| `src/main/link-status.ts` | The window that shows the address of the link under the mouse. |
| `window-page.ts` | The web preferences and the page load that snowy's small windows share. |
| `persist.ts` | Saves and restores the user's tabs. Saves a file after a quiet period. Sets a damaged file aside. |
| `look.ts` | Saves the wallpaper and the colors. Copies the user's picture. |
| `per-frame.ts` | Limits the state messages to one for each frame. |
| `permissions.ts` | Asks the user before a site gets the camera, the location and similar. Refuses agent tabs and the spare start page. |
| `screen-share.ts` | Gives screen sharing to the macOS picker. Refuses it with a notice on a macOS with no picker. |
| `spare-tab.ts` | Keeps one start page loaded for the next new tab. |
| `certificates.ts` | Opens local hosts that have a self-signed certificate. Asks the user first when the host is not this machine. |
| `site-info.ts` | Says how the page on screen connected, and opens its site menu: permission answers, and delete of cookies and data. |
| `sign-in.ts` | Asks for the name and password of a site or a proxy that uses HTTP sign-in. Only the page on screen of the user asks. |
| `local.ts` | Finds the repo and branch behind a localhost port, and stops that server on request. |
| `downloads.ts`, `downloads-plan.ts` | Downloads, toast, agent folders, save media. |
| `page-menu.ts` | The right-click menu of a page. |
| `download-list.ts` | The list of downloads and its actions. |
| `file-actions.ts` | Open File, Save Page As and View Source. No agent gets a source tab, and it is not saved, slept or reopened. |
| `send.ts`, `inspect.ts` | Send a tab or a picked element to an agent. |
| `find.ts` | Find in page. |
| `tab-menu.ts` | The right-click menu of a tab. No Electron at run time. |
| `navigation.ts` | Follows the load of a page, and lists its history for the Back and Forward menus. |
| `page-fullscreen.ts` | A page in full screen: takes the window with it, and puts the window back. |
| `fullscreen-notice.ts` | The line that names the site when a page fills the screen. |
| `page-bookmark.ts` | The star in the address field and Cmd+D. A removed bookmark goes back to its folder on the next press. |
| `history-view.ts` | Gives the History view its pages, and removes one page or a time range. |
| `unsaved.ts` | Asks a page before its tab closes, with a limit for one that hangs. |
| `zoom.ts` | The zoom steps of a page, and its level in percent. |
| `frozen.ts` | The pages that do not respond: the question, Wait, and a reload with a new process. |
| `page-tools.ts` | Developer tools of a page: open and close, Inspect Element, JavaScript Console. |
| `file-menu.ts`, `file-drag.ts`, `folder-actions.ts`, `video.ts` | Files panel menu, drag-out, Open in Cursor and GitHub, video viewer. |
| `pull-request.ts` | Adds a picture or a video to the comment box of a GitHub pull request. |
| `recorder.ts`, `recording-plan.ts`, `mp4.ts` | Tab recording to MP4. |
| `install-command.ts`, `command-menu.ts` | The `snowy` shim and its menu item. |
| `devices/` | iOS and Android drivers, frame stream, the Devices panel service. |

## Agent server (`src/main/agent`)

| File | Job |
| --- | --- |
| `server.ts` | Socket server. Pairing, grants, per-client state, kill switch, per-agent stop. |
| `tools.ts` | Runs one tool call. Defines `Host`, the app functions a tool may use. |
| `cdp.ts` | Chrome debugger calls: outline, text, click, type, screenshot. |
| `outline.ts` | Turns the accessibility tree into a list of elements. |
| `seen.ts` | Page scripts that find the text and the controls a person cannot see. |
| `refs.ts` | Gives each element a ref that no later page of the tab uses again. |
| `tool-error.ts` | The error an agent can read. |
| `gate.ts` | The 10 minute write window. |
| `action-log.ts` | What each agent did, in memory. Keeps no typed text and no URL query. |
| `sites.ts` | The lists of guarded and sensitive sites. |
| `pacer.ts` | Random pause and per-minute limit. |
| `questions.ts` | The `ask_user` and `request_human` queue. 3 open questions for each client. `ask_user` times out after 30 minutes. |
| `grants.ts` | Grants with hashed keys. |
| `stops.ts` | Reads what the user stopped before the last quit. |
| `page-log.ts` | Console messages and requests of each page. An agent reads only those from a time it could use the tab. |
| `session.ts` | One connection: its profiles, the tabs of its session, the shared tabs and its last writes. |
| `pointer.ts` | Events for the pointer overlay. |
| `inbox.ts`, `selector.ts` | What the user sent to an agent, and the CSS selector of a picked element. |
| `signin.ts`, `waits.ts` | Login page detection and the "waiting on you" state. |
| `secret.ts` | Types a secret into a field and hides it from reads. |
| `secret-fields.ts` | Finds filled password, code and card fields, and paints them black in a screenshot. |
| `mentions.ts`, `recipes.ts` | The mention board and the recipe files. |
| `attachments.ts`, `attachment-files.ts` | Files the user attached, and their checks. |
| `device-tools.ts` | The device tools and their per-device approval. |

## Shared (`src/shared`)

| File | Job |
| --- | --- |
| `types.ts` | `AppState`, `Tab`, `AgentInfo`, `PromptData`, `SnowyApi`. |
| `tools.ts` | The tool list with its zod schemas. |
| `args.ts` | Turns `key=value` words into tool arguments. |
| `socket.ts` | Socket path and the line splitter. |
| `palette.ts` | Command bar results and bangs. The address field uses the same matching. |
| `suggestions.ts` | The types of the list under the address field. |
| `look.ts` | The wallpapers and color schemes, and the palette of a picture. |
| `history.ts` | Which visited pages are kept, and the search in them. |
| `image.ts` | Splits the image off a tool result. |
| `url.ts` | Turns typed text into a URL or a search. |
| `link-status.ts` | Makes a link address safe to show, and cuts it to the width of its box. |
| `blocks.ts` | Finds the code blocks and tables in an agent's text, and builds their clipboard content. |

## Window UI (`src/renderer`)

| File | Job |
| --- | --- |
| `App.tsx` | Sidebar, spaces, tabs, toolbar. |
| `PinnedTab.tsx` | The icon button of a pinned tab, and the favicon that tab rows use too. |
| `Home.tsx` | Agents, questions, the Review queue and recipe progress. |
| `HomeTop.tsx` | The clock and the search field of Home. |
| `Wallpaper.tsx`, `LookPanel.tsx` | The picture behind the window, and the sidebar view that picks it and the colors. |
| `colors.ts`, `colors.css` | Give the palette to the style sheets. |
| `Activity.tsx` | The list of what the agents did, on Home. |
| `ReviewQueue.tsx`, `RecipeRuns.tsx` | The two Home lists. |
| `QuestionText.tsx` | The text of a question card. |
| `CommandLine.tsx` | A terminal command to copy, and the Copy button that question cards use too. |
| `BookmarksPanel.tsx` | Bookmark folders, search, import, edit and delete. |
| `HistoryPanel.tsx` | Visited pages by day, search, remove and clear. |
| `behind.ts` | Cmd+click and middle click on a control that opens a tab. |
| `FilesPanel.tsx` | Folder tree, search, Show in Finder. |
| `DevicesPanel.tsx`, `DeviceScreen.tsx` | The Devices list and the live screen. |
| `VideoViewer.tsx` | The video review page. |
| `ErrorPage.tsx` | Says why a page did not load or crashed, with Try again. For a page that does not respond it has Wait, Reload and Close Tab. |
| `FindBar.tsx` | The find bar, in the place of the address field. |
| `HistoryButton.tsx` | Back and Forward, with the history menu on a right-click or a long press. |
| `SiteButton.tsx` | The lock or warning at the left end of the address field. |
| `Inspect.tsx`, `RecordButton.tsx` | The Point and Record buttons. |
| `Toast.tsx`, `DownloadToast.tsx` | Short notices and the download toast. |
| `DownloadsPanel.tsx` | The downloads list in the sidebar, and its button with the progress. |
| `ConnectCard.tsx`, `WriteCard.tsx`, `AttachCard.tsx`, `SecretCard.tsx` | The approval cards. |
| `SignInCard.tsx` | The name and password card of an HTTP sign-in. |
| `Palette.tsx` | The command bar. |
| `useSuggestions.ts`, `SuggestionList.tsx` | The lines under an address field, for the toolbar and Home. `suggestions-main.tsx` draws them in their own window. |
| `overlay-main.ts` | Draws the agent cursor, ripple and glow. |
| `link-status-main.ts` | Draws the address of the link under the mouse. |
| `state.ts` | Holds the latest `AppState` for React. |

## Tools

- **Tabs:** `list_profiles`, `list_tabs`, `new_tab`, `close_tab`, `navigate`, `read_page`, `get_page_text`, `find`, `screenshot`, `click`, `type`.
- **Debug:** `console_log`, `network_log`.
- **Files:** `attached_files`, `read_attachment`, `upload_file`, `last_download`.
- **The user:** `ask_user`, `request_human`, `request_secret`, `wait_for_signin`, `inbox`, `mention`.
- **Recipes:** `recipe_list`, `recipe_get`, `recipe_step`.
- **Devices:** `device_list`, `device_screenshot`, `device_tap`, `device_swipe`, `device_type`, `device_key`.
- **Other:** `action_status`.

`read_page` and `find` give one line for each element, `ref role name` with a tab before the value of a field, and like `get_page_text` they take `offset` and `limit` and give `next` when there is more.

`get_page_text` gives the visible text, and `hidden`, the number of characters it left out. `hidden: true` gives those instead. `read_page` and `find` put `hidden` before the role of a button, link, heading, menu item or tab that a person cannot see.

`click`, `type`, `upload_file`, `device_tap`, `device_swipe`, `device_type` and `device_key` are write tools, and need an approval. `device_screenshot` needs the same device approval. `new_tab` and `navigate` show a card for a sensitive site, and for a link that can carry what was read to another site. A tool on a tab that shows a sensitive site asks first. The list of sensitive sites is in `sites.ts` and is not complete. A page that the tab moves to during a call is left out of the reply, of `list_tabs` and of the logs until the user allows the site. Other tools show no approval card, but some change things: `close_tab` changes tabs, and `request_secret` types the value that the user enters.

## Keyboard

| Key | Action |
| --- | --- |
| Cmd+T | New tab |
| Cmd+K | Command bar |
| Cmd+L | Go to the address field |
| Cmd+Enter | In the address field, open the address in a new tab. With Shift, search Google in one. |
| Cmd+click, middle click | Open a link, a bookmark or a new tab behind the page. Cmd+Shift+click on a link opens it in front. |
| Cmd+[, Cmd+] | Back, forward |
| Cmd+. | Stop the load of the page |
| Ctrl+Tab, Ctrl+Shift+Tab | Next tab, previous tab of the space |
| Cmd+1 to Cmd+8 | That tab of the space, pinned tabs first, then from the top. Cmd+9 is the last one. |
| Cmd+W | Close tab. A pinned tab stays, and another tab shows. |
| Cmd+Shift+T | Reopen closed tab |
| Cmd+Shift+S | Send tab to agent |
| Cmd+Shift+I | Point at an element and send it |
| Cmd+Shift+H | Take over a tab, or hand it back |
| Cmd+Option+R | Record tab, or stop |
| Cmd+O | Open a file in a tab |
| Cmd+S | Save the page |
| Option+Cmd+U | View the source of the page |
| Cmd+P | Print the page, or save it as a PDF |
| Cmd+D | Bookmark the page, or remove the bookmark |
| Cmd+F | Find in page |
| Cmd+G, Cmd+Shift+G | Next match, previous match |
| Cmd+Y | Show the history |
| Cmd+Plus, Cmd+-, Cmd+0 | Zoom in, zoom out, actual size |
| Cmd+Option+I | Developer tools of the page |
| Cmd+Option+C | Inspect an element |
| Cmd+Option+J | JavaScript console |
| Ctrl+Cmd+S | Hide or show the sidebar |
| Cmd+Option+L | Downloads list. It shows a hidden sidebar |
| Cmd+Shift+. | Stop all agents |
