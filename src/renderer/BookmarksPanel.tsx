import { useEffect, useMemo, useState } from 'react'
import { BookmarkIcon, ChevronDown, ChevronRight, Download, Globe, HistoryIcon, Pencil, Search, Trash2 } from 'lucide-react'
import { keyOf, searchBookmarks, type Bookmark } from '../shared/bookmarks'
import { behindClicks } from './behind'
import './bookmarks.css'
import { composing } from './ime'

type Folder = { name: string; path: string[]; folders: Folder[]; items: Bookmark[] }

/** Builds the folder tree. A bookmark with no folder sits at the top. */
function buildTree(list: Bookmark[]): Folder {
  const root: Folder = { name: '', path: [], folders: [], items: [] }
  for (const bookmark of list) {
    let node = root
    for (const name of bookmark.folder) {
      let next = node.folders.find((folder) => folder.name === name)
      if (!next) {
        next = { name, path: [...node.path, name], folders: [], items: [] }
        node.folders.push(next)
      }
      node = next
    }
    node.items.push(bookmark)
  }
  return root
}

type Where = { profileId: string; groupId: string }

/** What a row needs from the panel. `editing` is the key of the bookmark whose form is open. */
type RowActions = {
  open: (bookmark: Bookmark, behind: boolean) => void
  editing: string | null
  edit: (key: string | null) => void
}

export default function BookmarksPanel({ where, onHistory }: { where: Where; onHistory: () => void }) {
  const [list, setList] = useState<Bookmark[]>([])
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const tree = useMemo(() => buildTree(list), [list])
  const hits = query.trim() ? searchBookmarks(list, query, 200) : null

  useEffect(() => {
    const load = () => void window.snowy.bookmarksList().then(setList)
    load()
    return window.snowy.onBookmarks(load)
  }, [])

  const actions: RowActions = {
    open: (bookmark, behind) => window.snowy.open(bookmark.url, where.profileId, where.groupId, false, behind),
    editing,
    edit: setEditing
  }

  return (
    <div className="panel">
      <div className="panel-bar">
        <label className="panel-search">
          <Search size={14} />
          <input value={query} spellCheck={false} placeholder="Search bookmarks" onChange={(e) => setQuery(e.target.value)} />
        </label>
        <button className="icon" aria-label="Import bookmarks" title="Import bookmarks" onClick={() => window.snowy.bookmarksImportMenu()}>
          <Download size={14} />
        </button>
        <button className="icon" aria-label="History" title="History (Cmd+Y)" onClick={onHistory}>
          <HistoryIcon size={14} />
        </button>
      </div>
      <div className="panel-list">
        {hits ? (
          hits.length === 0 ? (
            <p className="bookmarks-empty">No bookmark matches.</p>
          ) : (
            hits.map((bookmark) => <Row key={keyOf(bookmark)} bookmark={bookmark} actions={actions} depth={0} />)
          )
        ) : list.length === 0 ? (
          <div className="bookmarks-empty">
            <BookmarkIcon size={18} />
            <p>No bookmarks yet.</p>
            <button className="import" onClick={() => window.snowy.bookmarksImportMenu()}>
              <Download size={14} />
              Import bookmarks
            </button>
          </div>
        ) : (
          <Branch folder={tree} depth={0} open={open} toggle={(path) => setOpen({ ...open, [path]: !open[path] })} actions={actions} />
        )}
      </div>
    </div>
  )
}

function Branch({
  folder,
  depth,
  open,
  toggle,
  actions
}: {
  folder: Folder
  depth: number
  open: Record<string, boolean>
  toggle: (path: string) => void
  actions: RowActions
}) {
  return (
    <>
      {folder.folders.map((child) => {
        const id = JSON.stringify(child.path)
        const Chevron = open[id] ? ChevronDown : ChevronRight
        return (
          <div key={id}>
            <div className="bookmark-row folder">
              <button className="bookmark" style={{ paddingLeft: 6 + depth * 12 }} aria-expanded={open[id] === true} onClick={() => toggle(id)}>
                <Chevron size={14} />
                <span className="title">{child.name}</span>
              </button>
              <button
                className="icon delete"
                aria-label={`Delete folder ${child.name}`}
                title="Delete folder"
                onClick={() => window.snowy.bookmarkFolderRemove(child.path)}
              >
                <Trash2 size={13} />
              </button>
            </div>
            {open[id] && <Branch folder={child} depth={depth + 1} open={open} toggle={toggle} actions={actions} />}
          </div>
        )
      })}
      {folder.items.map((bookmark) => (
        <Row key={keyOf(bookmark)} bookmark={bookmark} actions={actions} depth={depth} />
      ))}
    </>
  )
}

function Row({ bookmark, actions, depth }: { bookmark: Bookmark; actions: RowActions; depth: number }) {
  const key = keyOf(bookmark)
  if (actions.editing === key) return <EditForm bookmark={bookmark} onDone={() => actions.edit(null)} />
  return (
    <div className="bookmark-row">
      <button className="bookmark" style={{ paddingLeft: 6 + depth * 12 }} title={bookmark.url} {...behindClicks((behind) => actions.open(bookmark, behind))}>
        <Globe size={14} />
        <span className="title">{bookmark.title}</span>
      </button>
      <button className="icon" aria-label={`Edit ${bookmark.title}`} title="Edit" onClick={() => actions.edit(key)}>
        <Pencil size={13} />
      </button>
      <button className="icon delete" aria-label={`Delete ${bookmark.title}`} title="Delete" onClick={() => window.snowy.bookmarkRemove(key)}>
        <Trash2 size={13} />
      </button>
    </div>
  )
}

/** Enter or Save keeps the change. Escape or Cancel drops it. A refused address leaves the form open. */
function EditForm({ bookmark, onDone }: { bookmark: Bookmark; onDone: () => void }) {
  const [title, setTitle] = useState(bookmark.title)
  const [url, setUrl] = useState(bookmark.url)
  return (
    <form
      className="bookmark-edit"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !composing(e)) onDone()
      }}
      onSubmit={(e) => {
        e.preventDefault()
        void window.snowy.bookmarkEdit(keyOf(bookmark), title, url).then((saved) => saved && onDone())
      }}
    >
      <input autoFocus aria-label="Title" value={title} maxLength={200} onFocus={(e) => e.target.select()} onChange={(e) => setTitle(e.target.value)} />
      <input aria-label="Address" value={url} spellCheck={false} onChange={(e) => setUrl(e.target.value)} />
      <div className="buttons">
        <button type="button" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className="save">
          Save
        </button>
      </div>
    </form>
  )
}
