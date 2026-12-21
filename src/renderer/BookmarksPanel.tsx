import { useEffect, useMemo, useState } from 'react'
import { BookmarkIcon, ChevronDown, ChevronRight, Download, Globe, Search } from 'lucide-react'
import { searchBookmarks, type Bookmark } from '../shared/bookmarks'
import './bookmarks.css'

type Folder = { name: string; path: string; folders: Folder[]; items: Bookmark[] }

/** Builds the folder tree. A bookmark with no folder sits at the top. */
export function buildTree(list: Bookmark[]): Folder {
  const root: Folder = { name: '', path: '', folders: [], items: [] }
  for (const bookmark of list) {
    let node = root
    for (const name of bookmark.folder) {
      const path = `${node.path}/${name}`
      let next = node.folders.find((folder) => folder.path === path)
      if (!next) {
        next = { name, path, folders: [], items: [] }
        node.folders.push(next)
      }
      node = next
    }
    node.items.push(bookmark)
  }
  return root
}

type Where = { profileId: string; groupId: string }

export default function BookmarksPanel({ where }: { where: Where }) {
  const [list, setList] = useState<Bookmark[]>([])
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [query, setQuery] = useState('')
  const tree = useMemo(() => buildTree(list), [list])
  const hits = query.trim() ? searchBookmarks(list, query, 200) : null

  useEffect(() => {
    const load = () => void window.snowy.bookmarksList().then(setList)
    load()
    return window.snowy.onBookmarks(load)
  }, [])

  const go = (bookmark: Bookmark) => window.snowy.open(bookmark.url, where.profileId, where.groupId, false)

  return (
    <div className="bookmarks">
      <div className="bookmarks-bar">
        <label className="bookmarks-search">
          <Search size={14} />
          <input value={query} spellCheck={false} placeholder="Search bookmarks" onChange={(e) => setQuery(e.target.value)} />
        </label>
        <button className="icon" aria-label="Import bookmarks" title="Import bookmarks" onClick={() => window.snowy.bookmarksImportMenu()}>
          <Download size={14} />
        </button>
      </div>
      <div className="bookmarks-list">
        {hits ? (
          hits.length === 0 ? (
            <p className="bookmarks-empty">No bookmark matches.</p>
          ) : (
            hits.map((bookmark, index) => <Row key={`${index}:${bookmark.url}`} bookmark={bookmark} onOpen={go} depth={0} />)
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
          <Branch folder={tree} depth={0} open={open} toggle={(path) => setOpen({ ...open, [path]: !open[path] })} onOpen={go} />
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
  onOpen
}: {
  folder: Folder
  depth: number
  open: Record<string, boolean>
  toggle: (path: string) => void
  onOpen: (bookmark: Bookmark) => void
}) {
  return (
    <>
      {folder.folders.map((child) => {
        const Chevron = open[child.path] ? ChevronDown : ChevronRight
        return (
          <div key={child.path}>
            <button className="bookmark-folder" style={{ paddingLeft: 6 + depth * 12 }} onClick={() => toggle(child.path)}>
              <Chevron size={14} />
              <span className="title">{child.name}</span>
            </button>
            {open[child.path] && <Branch folder={child} depth={depth + 1} open={open} toggle={toggle} onOpen={onOpen} />}
          </div>
        )
      })}
      {folder.items.map((bookmark, index) => (
        <Row key={`${index}:${bookmark.url}`} bookmark={bookmark} onOpen={onOpen} depth={depth} />
      ))}
    </>
  )
}

function Row({ bookmark, onOpen, depth }: { bookmark: Bookmark; onOpen: (bookmark: Bookmark) => void; depth: number }) {
  return (
    <button className="bookmark" style={{ paddingLeft: 6 + depth * 12 }} title={bookmark.url} onClick={() => onOpen(bookmark)}>
      <Globe size={14} />
      <span className="title">{bookmark.title}</span>
    </button>
  )
}
