# Data model

## In memory

The tab store holds this state. The app saves the user's tabs in `tabs.json` and restores them asleep. It never saves an agent tab.

```mermaid
erDiagram
  PROFILE ||--|{ GROUP : has
  PROFILE ||--o{ TAB : holds
  GROUP ||--o{ TAB : lists
  PROFILE {
    string id
    string name
  }
  GROUP {
    string id
    string profileId
    string name
  }
  TAB {
    string id
    string profileId
    string groupId
    string url
    string title
    bool sleeping
    bool pinned
    string owner
  }
```

| Type | Fields |
| --- | --- |
| `Profile` (a space) | `id`, `name` |
| `Group` | `id`, `profileId`, `name` |
| `Tab` | `id`, `profileId`, `groupId`, `url`, `title`, `favicon`, `sleeping`, `loading`, `pinned`, `owner`, `audible`, `muted`, `source` |

- `owner` is the name of the agent that opened the tab. It is `null` for a tab the user opened.
- `loading`, `audible`, `muted` and `source` are not saved. An agent tab starts muted. `source` is the repo and branch of a localhost server, when snowy can find them.
- Every space has a group named `Main`. Its id is `<space id>-main`. An agent tab goes in a group named `Agent: <client>`.
- The user can drag a tab to another place in its group. `tabs.json` keeps the order. A tab cannot move to another group or space.
- The user can pin a tab of their own, never an agent tab. The pinned tabs of a space stand as icons above its groups, and `tabs.json` keeps the pin. A pinned tab keeps its group, so Unpin puts it back at the top of that group.
- Cmd+W does not close a pinned tab. It shows the unpinned tab of the user that was used last, or Home, and the pinned page stays loaded. To close a pinned tab, unpin it first. A page can still close itself with `window.close()`.
- Close Group does not close pinned tabs. They move to `Main` when their group goes. A group other than `Main` that holds only pinned tabs shows no heading.
- A close never brings a pinned tab to the front. When only pinned tabs are left, snowy shows Home.
- Reopen brings a pinned tab back pinned. `tabs.json` lists pinned tabs first, so its limit of 1000 tabs drops them last.
- Close Group closes the tabs of a group. A group other than `Main` is removed with them. A tab reopened from it goes to `Main`. snowy asks first when the group has more than 5 tabs, because Reopen keeps only 5, or when a tab has unsaved work.
- A space id is made from its name: lower case letters, digits and hyphens, at most 30 characters. A repeated name gets `-2`, `-3`.
- A space name is one line and at most 40 characters.
- The store keeps the last 5 closed tabs of each space.

## On disk

All files are in the app data folder. The folder is `~/Library/Application Support/snowy`.

| File | Content | Mode |
| --- | --- | --- |
| `spaces.json` | List of `{id, name}`. After a bad file, the spaces come from the saved tabs. | 0600 |
| `retired-spaces.json` | The ids of deleted spaces. No new space gets one of them. | 0600 |
| `grants.json` | For each client: name, SHA-256 hash of its key, spaces, expiry time. | 0600 |
| `stops.json` | Whether all agents are stopped, and the names of the stopped agents. A bad file stops all agents. | 0600 |
| `files-roots.json` | Folders shown in the files panel. The default is Downloads. | default |
| `bookmarks.json` | The imported bookmarks and the pages the user bookmarked: `title`, `url` and `folder` (a list of names). Only http and https. At most 20000. | 0600 |
| `tabs.json` | The user's tabs and the active tab. A bad file gives an empty restore. | 0600 |
| `history.json` | The pages the user visited: `url`, `title` and `profileId`, newest first. Only http and https. At most 5000. | 0600 |
| `sidebar.json` | `false` when the user hid the sidebar. A missing or bad file shows it. | 0600 |
| `look.json` | The wallpaper, the colors, and the palette of the user's picture. A bad part takes its default. | 0600 |
| `wallpaper.jpg` | A copy of the user's picture, at most 3200 pixels on its longest side. | 0600 |
| `recipes/<name>.json` | One recipe: `name`, `site`, and `steps` with `text` and `stop`. The user writes these. | default |
| `agent.sock` | The agent socket. | 0600 |
| `clients/<client>.key` | The key of one client. | 0600 |
| `Partitions/<space id>` | Cookies and storage of one space. | Electron |

When `spaces.json`, `tabs.json`, `bookmarks.json` or `history.json` cannot be read, snowy renames it to `<name>.bad` and shows a notice. Clear History and Delete space remove `history.json.bad`.

An address such as `http://name:password@host/` loads with its name and password, and no tab keeps them. The tab state, `tabs.json`, closed tabs and agent replies hold the address without them. A reload and a wake from sleep stay signed in, because Chromium keeps the full address in the memory of the page. After a restart the site asks again.

## Agent state in memory

For each client the server keeps:

- the tab scope: the tabs the agent may use
- the last results, and the last 10 writes of each session, for `action_status`
- a write gate for each host it writes on, and one for each guarded site
- the pacer with the times of recent writes
- the attached files, at most 20 files of 25 MB each, never saved
- the inbox: the tabs and elements the user sent
- the mentions, the last 50, and the recipe step it reported
- a write window for each device it uses

`AgentInfo` carries `inbox` (the unread count) and `waiting` (`'signin'` or `null`). `AppState` carries `inspect`, `find`, `bookmarked`, `addressFocus`, `problem`, `toast`, `mentions`, `recipeRuns`, `devices`, `sidebar`, `look` and `recording`.

## Files written outside the app data folder

- A saved image or video has a `.source.txt` file next to it. It holds the page address.
- A recording is in `Recordings` in the downloads root. An agent download is in `snowy/<client>` in the downloads root, and so is a screenshot saved with `save`.

## Wire format

One JSON object on one line.

- Request: `{ id, tool, args }`
- Response: `{ id, ok: true, result, actionId }` or `{ id, ok: false, error }`

A `screenshot` result carries `image`, a base64 JPEG. The MCP server sends it as an image. The `snowy` command saves it to a file and prints the path. With `save` the result also has `path`, and the command makes no second file. `cut` is true when a part of the element is outside the window.
