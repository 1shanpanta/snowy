import { Download, FolderSearch, Pause, Play, RotateCw, X, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { progressOf, sizeText, type DownloadEntry } from '../shared/downloads'
import './downloads.css'

export function useDownloads(): DownloadEntry[] {
  const [list, setList] = useState<DownloadEntry[]>([])
  useEffect(() => {
    let changed = false
    const stop = window.snowy.onDownloads((next) => {
      changed = true
      setList(next)
    })
    // A change that came first is newer than the answer.
    void window.snowy.downloads().then((first) => changed || setList(first))
    return stop
  }, [])
  return list
}

/** Opens and closes the list. The bar under the icon shows how far the running downloads are. */
export function DownloadsButton({ list, open, onClick }: { list: DownloadEntry[]; open: boolean; onClick(): void }) {
  const progress = progressOf(list)
  const running = list.some((entry) => entry.state === 'running')
  return (
    <button
      className={open ? 'icon on downloads-button' : 'icon downloads-button'}
      aria-label="Downloads"
      title="Downloads (Option+Cmd+L)"
      aria-pressed={open}
      onClick={onClick}
    >
      <Download size={15} />
      {running && (
        <span className={progress === null ? 'download-bar unsized' : 'download-bar'}>
          <i style={{ width: `${(progress ?? 1) * 100}%` }} />
        </span>
      )}
    </button>
  )
}

const STATE_WORDS = { paused: 'Paused', failed: 'Failed', cancelled: 'Cancelled' } as const

function detail(entry: DownloadEntry): string {
  const { state } = entry
  const words =
    state === 'running' || state === 'done'
      ? [sizeText(entry)]
      : [STATE_WORDS[state], state === 'paused' ? sizeText(entry) : null]
  return [...words, entry.by].filter(Boolean).join(' · ')
}

function Row({ entry }: { entry: DownloadEntry }) {
  const { id, name, state } = entry
  const act = (label: string, Icon: LucideIcon, action: Parameters<typeof window.snowy.download>[1]) => (
    <button className="icon" aria-label={`${label} ${name}`} title={label} onClick={() => window.snowy.download(id, action)}>
      <Icon size={14} />
    </button>
  )
  const active = state === 'running' || state === 'paused'
  return (
    <li className={`download is-${state}`}>
      {state === 'done' ? (
        <button className="download-name" title={`Open ${name}`} onClick={() => window.snowy.download(id, 'open')}>
          {name}
        </button>
      ) : (
        <span className="download-name" title={name}>
          {name}
        </span>
      )}
      {active ? act('Cancel', X, 'cancel') : act('Remove from the list', X, 'remove')}
      <span className="download-detail" title={detail(entry)}>
        {detail(entry)}
      </span>
      {state === 'running' && !entry.waiting && act('Pause', Pause, 'pause')}
      {state === 'paused' && act('Resume', Play, 'resume')}
      {entry.canRetry && act('Retry', RotateCw, 'retry')}
      {state === 'done' && act('Show in Finder', FolderSearch, 'reveal')}
      {active && entry.total > 0 && (
        <span className="download-bar" role="progressbar" aria-label={name} aria-valuemin={0} aria-valuemax={entry.total} aria-valuenow={entry.received}>
          <i style={{ width: `${Math.min(1, entry.received / entry.total) * 100}%` }} />
        </span>
      )}
    </li>
  )
}

/** The sidebar view with the downloads of this run. Escape closes it. */
export default function DownloadsPanel({ list, onClose }: { list: DownloadEntry[]; onClose(): void }) {
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => panel.current?.focus(), [])
  // A button that goes takes the keyboard with it, and Escape must still work. Bytes that arrive move no button.
  const buttons = list.map(({ id, state, waiting, canRetry }) => [id, state, waiting, canRetry].join()).join()
  useEffect(() => {
    if (document.hasFocus() && document.activeElement === document.body) panel.current?.focus()
  }, [buttons])
  return (
    <div
      className="panel downloads"
      ref={panel}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        onClose()
        window.snowy.focusPage()
      }}
    >
      <div className="downloads-head">
        <h2>Downloads</h2>
        {list.some((entry) => entry.state !== 'running' && entry.state !== 'paused') && (
          <button onClick={() => window.snowy.clearDownloads()}>Clear finished</button>
        )}
      </div>
      {list.length === 0 ? (
        <p className="panel-empty">No downloads</p>
      ) : (
        <ul className="panel-list">
          {list.map((entry) => (
            <Row key={entry.id} entry={entry} />
          ))}
        </ul>
      )}
    </div>
  )
}
