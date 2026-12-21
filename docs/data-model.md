# Data model

## In memory

The tab store holds this state. It is not saved. Tabs are gone after a restart.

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
    string owner
  }
```

| Type | Fields |
| --- | --- |
| `Profile` (a space) | `id`, `name` |
| `Group` | `id`, `profileId`, `name` |
| `Tab` | `id`, `profileId`, `groupId`, `url`, `title`, `favicon`, `sleeping`, `owner` |

- `owner` is the name of the agent that opened the tab. It is `null` for a tab the user opened.
- Every space has a group named `Main`. Its id is `<space id>-main`. An agent tab goes in a group named `Agent: <client>`.
- A space id is made from its name: lower case letters, digits and hyphens, at most 30 characters. A repeated name gets `-2`, `-3`.
- A space name is one line and at most 40 characters.
- The store keeps the last 5 closed tabs of each space.

## On disk

All files are in the app data folder. The folder is `~/Library/Application Support/snowy`.

| File | Content | Mode |
| --- | --- | --- |
| `spaces.json` | List of `{id, name}`. A bad file gives one space named Personal. | 0600 |
| `grants.json` | For each client: name, SHA-256 hash of its key, spaces, expiry time. | 0600 |
| `files-roots.json` | Folders shown in the files panel. The default is Downloads. | default |
| `agent.sock` | The agent socket. | 0600 |
| `clients/<client>.key` | The key of one client. | 0600 |
| `Partitions/<space id>` | Cookies and storage of one space. | Electron |

## Agent state in memory

For each client the server keeps:

- the tab scope: the tabs the agent may use
- the last results, for `action_status`
- the write gate, and one gate for each guarded site
- the pacer with the times of recent writes

## Wire format

One JSON object on one line.

- Request: `{ id, tool, args }`
- Response: `{ id, ok: true, result, actionId }` or `{ id, ok: false, error }`

A `screenshot` result carries `image`, a base64 JPEG. The MCP server sends it as an image. The `snowy` command saves it to a file and prints the path.
