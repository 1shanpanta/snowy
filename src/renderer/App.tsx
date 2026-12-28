import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import {
  BookmarkIcon,
  ChevronDown,
  Download,
  ChevronRight,
  Folder,
  FolderSearch,
  Hand,
  House,
  Layers,
  LoaderCircle,
  Paintbrush,
  PanelLeft,
  Pause,
  Plus,
  RotateCw,
  Smartphone,
  Snowflake,
  Star,
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import type { AppState, Tab } from '../shared/types'
import { localLabel, localPort } from '../shared/local'
import { paletteOf } from '../shared/look'
import { googleSearch, NEW_TAB_URL } from '../shared/url'
import { behindClicks } from './behind'
import BookmarksPanel from './BookmarksPanel'
import { colorVars } from './colors'
import DeviceScreen from './DeviceScreen'
import DevicesPanel from './DevicesPanel'
import DownloadsPanel, { DownloadsButton, useDownloads } from './DownloadsPanel'
import DownloadToast from './DownloadToast'
import ErrorPage from './ErrorPage'
import FilesPanel from './FilesPanel'
import FindBar from './FindBar'
import HistoryButton from './HistoryButton'
import HistoryPanel from './HistoryPanel'
import Home, { type Drafts } from './Home'
import { composing } from './ime'
import { InspectBar, InspectButton } from './Inspect'
import LookPanel from './LookPanel'
import PinnedTab, { Favicon } from './PinnedTab'
import RecordButton from './RecordButton'
import SiteButton from './SiteButton'
import { getSnapshot, subscribe } from './state'
import Toast from './Toast'
import { useSuggestions } from './useSuggestions'
import Wallpaper from './Wallpaper'

export default function App() {
  const state = useSyncExternalStore(subscribe, getSnapshot)
  return state ? <Shell state={state} /> : null
}

function Shell({ state }: { state: AppState }) {
  const active = state.tabs.find((tab) => tab.id === state.activeTabId)
  const sidebar = useRef<HTMLElement>(null)
  // Held here, because Home goes away when the user looks at a tab before the answer is sent.
  const [drafts, setDrafts] = useState<Drafts>({})
  // Before the browser drops the focus of the hidden field, which it does at the next frame.
  useLayoutEffect(() => {
    if (!state.sidebar && sidebar.current?.contains(document.activeElement)) window.snowy.focusPage()
  }, [state.sidebar])
  return (
    <div className={state.sidebar ? 'app' : 'app no-sidebar'} style={colorVars(paletteOf(state.look))}>
      <Wallpaper look={state.look} />
      {/* Hidden with CSS, so open folders and collapsed spaces are still there when it shows again. */}
      <Sidebar state={state} ref={sidebar} />
      <Toolbar state={state} tab={active} profileId={state.activeProfileId} />
      {state.home && <Home state={state} drafts={drafts} onDrafts={setDrafts} />}
      {state.devices && <DeviceScreen />}
      {!state.home && !state.devices && <div className="page-frame" />}
      {active && state.problem && !state.home && !state.devices && <ErrorPage problem={state.problem} tabId={active.id} loading={active.loading} />}
      <Toast />
      <DownloadToast toast={state.toast} />
    </div>
  )
}

/** A one-line name field. Enter saves, Escape or leaving the field cancels. */
function NameInput({
  initial = '',
  placeholder,
  onSave,
  onDone
}: {
  initial?: string
  placeholder?: string
  onSave: (name: string) => void
  onDone: () => void
}) {
  return (
    <input
      className="name-input"
      autoFocus
      defaultValue={initial}
      placeholder={placeholder}
      maxLength={40}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={onDone}
      onKeyDown={(e) => {
        if (composing(e)) return
        if (e.key === 'Escape') onDone()
        if (e.key === 'Enter') {
          onSave(e.currentTarget.value)
          onDone()
        }
      }}
    />
  )
}

function Sidebar({ state, ref }: { state: AppState; ref: RefObject<HTMLElement | null> }) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [renaming, setRenaming] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [view, setView] = useState<'tabs' | 'bookmarks' | 'files' | 'look' | 'history' | 'downloads'>('tabs')
  const [asked, setAsked] = useState(state.historyAsked)
  if (state.historyAsked !== asked) {
    setAsked(state.historyAsked)
    setView('history')
  }
  const downloads = useDownloads()
  const looking = !state.devices && view === 'look'
  const downloading = !state.devices && view === 'downloads'
  const show = (next: typeof view) => {
    setView(next)
    if (state.devices) window.snowy.setDevices(false)
  }
  useEffect(
    () =>
      window.snowy.onShowDownloads(() => {
        setView('downloads')
        // Closing Devices gives the keyboard to the page, so only when it is open.
        if (state.devices) window.snowy.setDevices(false)
      }),
    [state.devices]
  )
  // A bookmark opens in the current space.
  const activeTab = state.tabs.find((tab) => tab.id === state.activeTabId)
  const bookmarkProfile = state.activeProfileId
  const bookmarkGroup = activeTab?.groupId ?? `${bookmarkProfile}-main`
  return (
    <aside className="sidebar tile" ref={ref}>
      <div className="sidebar-top">
        <button
          className={looking ? 'icon on' : 'icon'}
          aria-label="Wallpaper and colors"
          title="Wallpaper and colors"
          aria-pressed={looking}
          onClick={() => show(looking ? 'tabs' : 'look')}
        >
          <Paintbrush size={15} />
        </button>
        {(downloads.length > 0 || downloading) && (
          <DownloadsButton list={downloads} open={downloading} onClick={() => show(downloading ? 'tabs' : 'downloads')} />
        )}
        <button className="icon" aria-label="Hide sidebar" title="Hide sidebar" onClick={() => window.snowy.setSidebar(false)}>
          <PanelLeft size={16} />
        </button>
      </div>
      {/* Outside the views, so Home is one click away in Tabs, Files and Devices alike. */}
      <div className="home-wrap">
        <button className={`home-row${state.home ? ' active' : ''}`} onClick={() => window.snowy.setHome(!state.home)}>
          <House size={15} />
          Home
          {state.questions.length > 0 && <span className="badge">{state.questions.length}</span>}
        </button>
      </div>
      {state.devices ? (
        <DevicesPanel />
      ) : view === 'downloads' ? (
        <DownloadsPanel list={downloads} onClose={() => show('tabs')} />
      ) : view === 'look' ? (
        <LookPanel look={state.look} />
      ) : view === 'files' ? (
        <FilesPanel />
      ) : view === 'bookmarks' ? (
        <BookmarksPanel where={{ profileId: bookmarkProfile, groupId: bookmarkGroup }} onHistory={() => setView('history')} />
      ) : view === 'history' ? (
        <HistoryPanel key={bookmarkProfile} where={{ profileId: bookmarkProfile, groupId: bookmarkGroup }} asked={asked} />
      ) : (
      <nav
        className="tree"
        // A middle click closes a tab, so it must not start autoscroll.
        onMouseDown={(e) => {
          if (e.button === 1) e.preventDefault()
        }}
        // Only the empty part of the list, not a row or a button in it.
        onDoubleClick={(e) => {
          if (e.target !== e.currentTarget) return
          const group = state.groups.find((g) => g.profileId === state.activeProfileId)
          window.snowy.open(NEW_TAB_URL, state.activeProfileId, group?.id ?? '', false)
        }}
      >
        {state.profiles.map((profile) => {
          const groups = state.groups.filter((g) => g.profileId === profile.id)
          const count = state.tabs.filter((t) => t.profileId === profile.id).length
          const pins = state.tabs.filter((t) => t.profileId === profile.id && t.pinned)
          const closed = collapsed[profile.id] === true
          const Chevron = closed ? ChevronRight : ChevronDown
          return (
            <section key={profile.id}>
              <div className="profile">
                {renaming === profile.id ? (
                  <NameInput
                    initial={profile.name}
                    onSave={(name) => window.snowy.renameSpace(profile.id, name)}
                    onDone={() => setRenaming(null)}
                  />
                ) : (
                  <button
                    className="profile-name"
                    onClick={() => setCollapsed({ ...collapsed, [profile.id]: !closed })}
                    onDoubleClick={() => setRenaming(profile.id)}
                    onContextMenu={() => window.snowy.spaceMenu(profile.id)}
                  >
                    <Chevron size={14} />
                    {profile.name}
                    <span className="count">{count}</span>
                  </button>
                )}
                {state.profiles.length > 1 && (
                  <button
                    className="icon delete-space"
                    aria-label={`Delete space ${profile.name}`}
                    title="Delete space"
                    onClick={() => window.snowy.deleteSpace(profile.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
                <button
                  className="icon"
                  aria-label={`New tab in ${profile.name}`}
                  {...behindClicks((behind) => window.snowy.open(NEW_TAB_URL, profile.id, groups[0]?.id ?? '', false, behind))}
                >
                  <Plus size={14} />
                </button>
              </div>
              {!closed && pins.length > 0 && (
                <div className="pins">
                  <TabList pinned tabs={pins} activeId={state.activeTabId} />
                </div>
              )}
              {!closed &&
                groups.map((group) => {
                  const all = state.tabs.filter((t) => t.groupId === group.id)
                  const rows = all.filter((t) => !t.pinned)
                  // A heading over nothing: every tab of the group is in the pinned row. Main always shows.
                  if (group.id !== `${profile.id}-main` && all.length > 0 && rows.length === 0) return null
                  return (
                    <div key={group.id} className="group">
                      <div className="group-name" onContextMenu={() => window.snowy.groupMenu(group.id)}>
                        {group.name}
                      </div>
                      <TabList tabs={rows} activeId={state.activeTabId} />
                    </div>
                  )
                })}
            </section>
          )
        })}
        {adding ? (
          <NameInput
            placeholder="Space name"
            onSave={(name) => window.snowy.addSpace(name)}
            onDone={() => setAdding(false)}
          />
        ) : (
          <button className="add-space" onClick={() => setAdding(true)}>
            <Plus size={14} />
            New space
          </button>
        )}
      </nav>
      )}
      {state.update && (
        <button
          className="update"
          title={`snowy ${state.update.version} is out. This opens the download page.`}
          onClick={() => window.snowy.openUpdate()}
        >
          <Download size={14} />
          <span>Update available</span>
          <span className="version">v{state.update.version}</span>
        </button>
      )}
      <div className="switch">
        <button className={!state.devices && view === 'tabs' ? 'on' : ''} aria-label="Tabs" title="Tabs" onClick={() => show('tabs')}>
          <Layers size={15} />
          <span className="label">Tabs</span>
        </button>
        <button className={!state.devices && view === 'bookmarks' ? 'on' : ''} aria-label="Bookmarks" title="Bookmarks" onClick={() => show('bookmarks')}>
          <BookmarkIcon size={15} />
          <span className="label">Bookmarks</span>
        </button>
        <button className={!state.devices && view === 'files' ? 'on' : ''} aria-label="Files" title="Files" onClick={() => show('files')}>
          <Folder size={15} />
          <span className="label">Files</span>
        </button>
        <button className={state.devices ? 'on' : ''} aria-label="Devices" title="Devices" onClick={() => window.snowy.setDevices(true)}>
          <Smartphone size={15} />
          <span className="label">Devices</span>
        </button>
      </div>
      {state.agentsStopped && (
        <div className="stopped">
          <Pause size={14} />
          <span>Agents are stopped</span>
          <button onClick={() => window.snowy.resumeAgents()}>Resume</button>
        </div>
      )}
    </aside>
  )
}

/**
 * The tabs of one group, or the pinned row of a space. Each list knows only its own drag, so a tab
 * cannot land in another group or space. In the row, `below` means right of the icon.
 */
function TabList({ tabs, activeId, pinned = false }: { tabs: Tab[]; activeId: string | null; pinned?: boolean }) {
  const [dragged, setDragged] = useState<string | null>(null)
  const [drop, setDrop] = useState<{ id: string; below: boolean } | null>(null)
  const end = () => {
    setDragged(null)
    setDrop(null)
  }
  return tabs.map((tab, index) => (
    <div
      key={tab.id}
      className={`${pinned ? 'pin-slot' : 'tab-slot'}${tab.id === dragged ? ' dragged' : ''}${drop?.id === tab.id ? (drop.below ? ' below' : ' above') : ''}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move'
        // A web page can take the drop too, so the drag carries no title and no address.
        e.dataTransfer.setData('application/x-snowy-tab', '')
        setDragged(tab.id)
      }}
      onDragOver={(e) => {
        if (!dragged) return
        e.preventDefault()
        const { left, top, width, height } = e.currentTarget.getBoundingClientRect()
        const below = pinned ? e.clientX > left + width / 2 : e.clientY > top + height / 2
        if (drop?.id !== tab.id || drop.below !== below) setDrop({ id: tab.id, below })
      }}
      onDragLeave={() => setDrop(null)}
      onDrop={(e) => {
        e.preventDefault()
        if (dragged && drop) window.snowy.moveTab(dragged, drop.below ? (tabs[index + 1]?.id ?? null) : tab.id)
        end()
      }}
      onDragEnd={end}
    >
      {pinned ? <PinnedTab tab={tab} active={tab.id === activeId} /> : <TabRow tab={tab} active={tab.id === activeId} />}
    </div>
  ))
}

function TabRow({ tab, active }: { tab: Tab; active: boolean }) {
  const port = localPort(tab.url)
  const where = port === null ? null : localLabel(port, tab.source)
  return (
    <div
      className={`tab${active ? ' active' : ''}${tab.sleeping ? ' sleeping' : ''}`}
      title={tab.title || tab.url}
      tabIndex={0}
      onClick={() => window.snowy.activate(tab.id)}
      // Not from the buttons in the row, which have their own Enter.
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) window.snowy.activate(tab.id)
      }}
      onContextMenu={() => window.snowy.tabMenu(tab.id)}
      onAuxClick={(e) => {
        if (e.button === 1) window.snowy.close(tab.id)
      }}
    >
      {tab.loading ? (
        <LoaderCircle size={14} className="spin" aria-label="Loading" />
      ) : tab.sleeping ? (
        <Snowflake size={14} />
      ) : (
        <Favicon tab={tab} size={14} />
      )}
      <span className="title">{tab.title || tab.url}</span>
      {where && (
        <span className="where" title={where}>
          {where}
        </span>
      )}
      {tab.audible && (
        <button
          className="icon sound"
          aria-label={tab.muted ? 'Unmute tab' : 'Mute tab'}
          onClick={(e) => {
            e.stopPropagation()
            window.snowy.setTabMuted(tab.id, !tab.muted)
          }}
        >
          {tab.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
        </button>
      )}
      <button
        className="icon close"
        aria-label="Close tab"
        onClick={(e) => {
          e.stopPropagation()
          window.snowy.close(tab.id)
        }}
      >
        <X size={14} />
      </button>
    </div>
  )
}

/** A local file tab shows its plain path instead of a file:// address. */
const localPath = (url: string): string | null => {
  if (!url.startsWith('file://')) return null
  try {
    return decodeURIComponent(new URL(url).pathname)
  } catch {
    return null
  }
}

const shownAddress = (tab: Tab | undefined): string => (tab ? (localPath(tab.url) ?? tab.url) : '')

function Toolbar({ state, tab, profileId }: { state: AppState; tab: Tab | undefined; profileId: string }) {
  const covered = state.home || state.devices
  // Home and Devices hide the tab, so there the field is empty and opens a new tab, as the field of Home does.
  const active = covered ? undefined : tab
  const key = active ? `${active.id}|${active.url}` : ''
  const [draft, setDraft] = useState(shownAddress(active))
  const [draftKey, setDraftKey] = useState(key)
  // True from the first keystroke until the text is used, so a page that moves does not erase it.
  const [typing, setTyping] = useState(false)
  // Point at Element and Find take the field away, and a field that goes sends no blur.
  if (typing && (state.inspect.phase !== 'off' || state.find)) setTyping(false)
  // While the user types on the same tab the old key stays, so a page that moved shows its address later.
  if (draftKey !== key && (!typing || !draftKey.startsWith(`${active?.id}|`))) {
    setDraftKey(key)
    setDraft(shownAddress(active))
    setTyping(false)
  }
  // A load that was stopped, or became a download, leaves the page the tab had, so the typed text goes.
  const [wasLoading, setWasLoading] = useState(active?.loading)
  if (wasLoading !== active?.loading) {
    setWasLoading(active?.loading)
    if (!active?.loading && !typing) setDraft(shownAddress(active))
  }
  const address = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!state.addressFocus) return
    address.current?.focus()
    // An address that already has the keyboard gets no focus event, which selects its text.
    address.current?.select()
  }, [state.addressFocus])
  const closedCount = state.closedCount[profileId] ?? 0
  const filePath = active ? localPath(active.url) : null

  // Esc, or a click in the page, closes the list. The next keystroke opens it again.
  const [dismissed, setDismissed] = useState(false)
  const list = useSuggestions(
    typing && !dismissed && !state.find && state.inspect.phase === 'off' ? draft : '',
    // No line for the tab the user already looks at.
    state.tabs.filter((tab) => tab.profileId === profileId && (covered || tab.id !== state.activeTabId))
  )

  // A new tab goes to the group of the tab in front.
  const groupId = tab?.groupId ?? state.groups.find((g) => g.profileId === profileId)?.id ?? ''
  const go = (text: string, newTab = false) => {
    setTyping(false)
    if (active && !newTab) window.snowy.navigate(active.id, text)
    else window.snowy.open(text, profileId, groupId, false)
  }
  // The shown address of a file tab is its plain path, so an unchanged one loads the tab's own URL.
  const entered = () => (active && draft === shownAddress(active) ? active.url : draft)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    go(entered())
  }
  /** A click with Cmd opens the line behind the page, and Cmd+Enter in front of it. */
  const take = (id: string, newTab: boolean, behind = false) => {
    const index = list.indexOf(id)
    const action = list.items[index]?.action
    if (!action || action.type === 'command') return
    setTyping(false)
    if (action.type === 'activate') {
      setDraft(shownAddress(active))
      return window.snowy.activate(action.tabId)
    }
    const input = index === 0 ? entered() : action.input
    if (newTab) {
      setDraft(shownAddress(active))
      return window.snowy.open(input, profileId, groupId, false, behind)
    }
    if (index > 0) setDraft(input)
    go(input)
  }
  useEffect(() =>
    window.snowy.onSuggestion((event) => {
      if (event.type === 'hover') list.select(event.id)
      else if (event.type === 'pick') take(event.id, event.newTab, true)
      else setDismissed(true)
    })
  )

  // The list is a window of its own, so it gets the place of the field and follows its width. The field
  // is the whole form, with the site button and the star beside the text.
  const box = useRef<HTMLFormElement>(null)
  const drawn = JSON.stringify([list.rows, list.pick])
  useLayoutEffect(() => {
    const field = box.current
    if (!field || list.rows.length === 0) return window.snowy.hideSuggestions()
    const show = () => {
      const { left, bottom, width } = field.getBoundingClientRect()
      window.snowy.showSuggestions(list.rows, list.pick, { x: left, y: bottom + 4, width })
    }
    show()
    const observer = new ResizeObserver(show)
    observer.observe(field)
    return () => observer.disconnect()
    // `drawn` stands for the rows and the mark.
  }, [drawn])

  return (
    <header className="toolbar tile">
      {!state.sidebar && (
        <button className="icon show-sidebar" aria-label="Show sidebar" title="Show sidebar" onClick={() => window.snowy.setSidebar(true)}>
          <PanelLeft size={16} />
          {state.questions.length > 0 && <span className="badge">{state.questions.length}</span>}
        </button>
      )}
      <HistoryButton back tabId={active?.id} disabled={!state.history.back} />
      <HistoryButton back={false} tabId={active?.id} disabled={!state.history.forward} />
      <button
        className="icon"
        aria-label={active?.loading ? 'Stop' : 'Reload'}
        title={active?.loading ? 'Stop' : undefined}
        disabled={!active}
        onClick={() => active && (active.loading ? window.snowy.stop(active.id) : window.snowy.reload(active.id))}
      >
        {active?.loading ? <X size={16} /> : <RotateCw size={16} />}
      </button>
      {state.find ? (
        <FindBar find={state.find} />
      ) : state.inspect.phase === 'off' ? (
        <form ref={box} className="address" onSubmit={submit}>
          {state.connection && <SiteButton connection={state.connection} edited={typing || draft !== shownAddress(active)} />}
          <input
            ref={address}
            value={draft}
            spellCheck={false}
            placeholder="Search or enter address"
            onChange={(e) => {
              setDraft(e.target.value)
              setTyping(true)
              setDismissed(false)
              list.select(null)
            }}
            onFocus={(e) => e.target.select()}
            // Once the user leaves the field, the next page must show its own address.
            onBlur={() => setTyping(false)}
            onKeyDown={(e) => {
              if (composing(e)) return
              const open = list.items.length > 0
              // Enter searches Perplexity. Shift+Enter searches Google. With Cmd, either one opens in a new tab.
              // A plain Enter on the first line submits the form.
              if (e.key === 'Enter' && e.shiftKey) go(googleSearch(draft), e.metaKey)
              else if (e.key === 'Enter' && list.pick > 0) take(list.items[list.pick]!.id, e.metaKey)
              else if (e.key === 'Enter' && e.metaKey) go(entered(), true)
              else if (open && e.key === 'ArrowDown') list.step(1)
              else if (open && e.key === 'ArrowUp') list.step(-1)
              else if (open && e.key === 'Escape') setDismissed(true)
              else if (e.key === 'Escape') {
                const field = e.currentTarget
                // Now, so the address is in the field before it is selected.
                flushSync(() => {
                  setDraft(shownAddress(active))
                  setTyping(false)
                })
                field.select()
              } else return
              e.preventDefault()
            }}
          />
          {state.zoom !== 100 && (
            <button
              type="button"
              className="zoom"
              aria-label={`Zoom ${state.zoom}%, set to 100%`}
              title="Actual size (Cmd+0)"
              onClick={() => window.snowy.resetZoom()}
            >
              {state.zoom}%
            </button>
          )}
          <button
            type="button"
            className="icon star"
            aria-label="Bookmark this page"
            title={`${state.bookmarked ? 'Remove bookmark' : 'Bookmark this page'} (Cmd+D)`}
            aria-pressed={state.bookmarked === true}
            disabled={state.bookmarked === null}
            onClick={() => window.snowy.toggleBookmark()}
          >
            <Star size={14} fill={state.bookmarked ? 'currentColor' : 'none'} />
          </button>
        </form>
      ) : (
        <InspectBar inspect={state.inspect} />
      )}
      <InspectButton inspect={state.inspect} disabled={!active} />
      {filePath && (
        <button className="reopen finder" aria-label="Show in Finder" title="Show in Finder" onClick={() => window.snowy.reveal(filePath)}>
          <FolderSearch size={14} />
          <span className="label">Show in Finder</span>
        </button>
      )}
      {state.control && (
        <button
          className={`reopen${state.control === 'user' ? ' on' : ''}`}
          aria-label={state.control === 'user' ? 'Hand back' : 'Take over'}
          title={`${state.control === 'user' ? 'Hand back' : 'Take over'} (Cmd+Shift+H)`}
          onClick={() => window.snowy.toggleTakeover()}
        >
          <Hand size={14} />
          <span className="label">{state.control === 'user' ? 'Hand back' : 'Take over'}</span>
        </button>
      )}
      <RecordButton recording={state.recording} canRecord={active !== undefined && !active.sleeping} />
      <button
        className="reopen"
        aria-label={`Reopen ${closedCount}`}
        title="Reopen closed tabs"
        disabled={closedCount === 0}
        onClick={() => window.snowy.reopen(profileId, 5)}
      >
        <Undo2 size={14} />
        <span className="label">Reopen</span>
        {closedCount > 0 && <span className="count">{closedCount}</span>}
      </button>
      {!state.sidebar && state.agentsStopped && (
        <button className="reopen on" title="Agents are stopped" onClick={() => window.snowy.resumeAgents()}>
          <Pause size={14} />
          Resume
        </button>
      )}
    </header>
  )
}
