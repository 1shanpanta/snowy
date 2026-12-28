import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, File, FolderPlus, FolderSearch, Search, X } from 'lucide-react'
import { LIST_LIMIT } from '../shared/files'
import type { FileEntry } from '../shared/types'
import { onRowEnter } from './row'
import './files.css'

const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/'))
const baseOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)

export default function FilesPanel() {
  const [roots, setRoots] = useState<string[]>([])
  const [children, setChildren] = useState<Record<string, FileEntry[]>>({})
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<FileEntry[] | null>(null)
  const [compareFirst, setCompareFirst] = useState<string | null>(null)
  const latest = useRef(0)

  // The folder list lives in the main process, so this syncs once with it when the panel opens.
  useEffect(() => {
    void window.snowy.filesRoots().then(setRoots)
  }, [])

  // The row menu is built in main. It tells the panel which video starts a compare.
  useEffect(() => window.snowy.onFilesCompare(setCompareFirst), [])

  const menu = (path: string) => window.snowy.filesMenu(path, compareFirst)

  const toggle = async (path: string) => {
    const nowOpen = !open[path]
    setOpen({ ...open, [path]: nowOpen })
    if (!nowOpen) return
    // Read again on each open, with the folders still open inside it, because files change on disk.
    const shown = [path, ...Object.keys(open).filter((other) => open[other] && other.startsWith(`${path}/`))]
    await Promise.all(
      shown.map(async (folder) => {
        const entries = await window.snowy.filesList(folder)
        setChildren((current) => ({ ...current, [folder]: entries }))
      })
    )
  }

  const search = async (text: string, folders = roots) => {
    setQuery(text)
    const ticket = ++latest.current
    if (!text.trim()) return setHits(null)
    const lists = await Promise.all(folders.map((root) => window.snowy.filesSearch(root, text)))
    // A root inside another root finds the same file twice.
    if (ticket === latest.current) setHits([...new Map(lists.flat().map((hit) => [hit.path, hit])).values()])
  }

  return (
    <div className="panel">
      <div className="panel-bar">
        <label className="panel-search">
          <Search size={14} />
          <input
            value={query}
            spellCheck={false}
            placeholder="Search files"
            onChange={(e) => void search(e.target.value)}
          />
        </label>
        <button
          className="icon"
          aria-label="Add folder"
          onClick={() =>
            void window.snowy.filesAddRoot().then((next) => {
              setRoots(next)
              if (query.trim()) void search(query, next)
            })
          }
        >
          <FolderPlus size={14} />
        </button>
      </div>
      {compareFirst && (
        <div className="files-compare">
          <span title={compareFirst}>Right-click a video to compare with {baseOf(compareFirst)}</span>
          <button className="icon" aria-label="Cancel compare" onClick={() => setCompareFirst(null)}>
            <X size={14} />
          </button>
        </div>
      )}
      <div className="panel-list">
        {hits ? (
          hits.length === 0 ? (
            <p className="panel-empty">No match</p>
          ) : (
            <Branch entries={hits} depth={0} hinted loaded={children} open={open} toggle={toggle} onMenu={menu} />
          )
        ) : roots.length === 0 ? (
          <p className="panel-empty">Add a folder to see its files.</p>
        ) : (
          roots.map((root) => (
            <section key={root}>
              <div className="root">
                <button
                  className="root-name"
                  onClick={() => void toggle(root)}
                  onContextMenu={() => menu(root)}
                  title={root}
                >
                  {open[root] ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  {baseOf(root)}
                </button>
                <button
                  className="icon"
                  aria-label={`Remove ${baseOf(root)}`}
                  onClick={() => void window.snowy.filesRemoveRoot(root).then(setRoots)}
                >
                  <X size={14} />
                </button>
              </div>
              {open[root] && (
                <Branch
                  entries={children[root] ?? []}
                  depth={1}
                  loaded={children}
                  open={open}
                  toggle={toggle}
                  onMenu={menu}
                />
              )}
            </section>
          ))
        )}
      </div>
    </div>
  )
}

type BranchProps = {
  entries: FileEntry[]
  depth: number
  /** Search hits name their folder. */
  hinted?: boolean
  loaded: Record<string, FileEntry[]>
  open: Record<string, boolean>
  toggle: (path: string) => Promise<void>
  onMenu: (path: string) => void
}

function Branch(props: BranchProps) {
  const { entries, depth, hinted, loaded, open, toggle, onMenu } = props
  const rows = entries.map((entry) => {
    const Chevron = open[entry.path] ? ChevronDown : ChevronRight
    const hint = hinted ? folderOf(entry.path) : undefined
    const run = () => (entry.dir ? void toggle(entry.path) : window.snowy.openFile(entry.path))
    return (
      <div key={entry.path}>
        <div
          className="file"
          style={{ paddingLeft: 6 + depth * 12 }}
          tabIndex={0}
          onClick={run}
          onKeyDown={onRowEnter(run)}
          draggable={!entry.dir}
          onDragStart={(e) => {
            // The page-level drag is replaced by a native file drag that main starts.
            e.preventDefault()
            window.snowy.filesDrag(entry.path)
          }}
          onContextMenu={() => onMenu(entry.path)}
          title={entry.path}
        >
          {entry.dir ? <Chevron size={14} /> : <File size={14} />}
          <span className="name">{entry.name}</span>
          {hint && <span className="hint">{baseOf(hint)}</span>}
          <button
            className="icon reveal"
            aria-label="Show in Finder"
            onClick={(e) => {
              e.stopPropagation()
              window.snowy.reveal(entry.path)
            }}
          >
            <FolderSearch size={14} />
          </button>
        </div>
        {entry.dir && open[entry.path] && (
          <Branch {...props} entries={loaded[entry.path] ?? []} depth={depth + 1} hinted={false} />
        )}
      </div>
    )
  })
  return (
    <>
      {rows}
      {!hinted && entries.length === LIST_LIMIT && (
        <p className="panel-empty">Only the first {LIST_LIMIT} are here. Search to find the rest.</p>
      )}
    </>
  )
}
