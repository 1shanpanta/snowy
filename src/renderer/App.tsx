import { useState, useSyncExternalStore, type FormEvent } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderSearch,
  Globe,
  House,
  Layers,
  Pause,
  Plus,
  RotateCw,
  Smartphone,
  Snowflake,
  Undo2,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import type { AppState, Tab } from '../shared/types'
import { localLabel, localPort } from '../shared/local'
import { NEW_TAB_URL } from '../shared/url'
import DeviceScreen from './DeviceScreen'
import DevicesPanel from './DevicesPanel'
import DownloadToast from './DownloadToast'
import FilesPanel from './FilesPanel'
import Home from './Home'
import { InspectBar, InspectButton } from './Inspect'
import RecordButton from './RecordButton'
import { getSnapshot, subscribe } from './state'
import Toast from './Toast'

export default function App() {
  const state = useSyncExternalStore(subscribe, getSnapshot)
  return state ? <Shell state={state} /> : null
}

function Shell({ state }: { state: AppState }) {
  const active = state.tabs.find((tab) => tab.id === state.activeTabId)
  const profileId = active?.profileId ?? state.profiles[0]?.id ?? ''
  return (
    <div className="app">
      <Sidebar state={state} />
      <Toolbar state={state} active={active} profileId={profileId} />
      {state.home && <Home state={state} />}
      {state.devices && <DeviceScreen />}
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
        if (e.key === 'Escape') onDone()
        if (e.key === 'Enter') {
          onSave(e.currentTarget.value)
          onDone()
        }
      }}
    />
  )
}

function Sidebar({ state }: { state: AppState }) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [renaming, setRenaming] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [view, setView] = useState<'tabs' | 'files'>('tabs')
  const show = (next: 'tabs' | 'files') => {
    setView(next)
    if (state.devices) window.snowy.setDevices(false)
  }
  return (
    <aside className="sidebar">
      <div className="sidebar-top" />
      {state.devices ? (
        <DevicesPanel />
      ) : view === 'files' ? (
        <FilesPanel />
      ) : (
      <nav className="tree">
        <button className={`home-row${state.home ? ' active' : ''}`} onClick={() => window.snowy.setHome(!state.home)}>
          <House size={14} />
          Home
          {state.questions.length > 0 && <span className="badge">{state.questions.length}</span>}
        </button>
        {state.profiles.map((profile) => {
          const groups = state.groups.filter((g) => g.profileId === profile.id)
          const count = state.tabs.filter((t) => t.profileId === profile.id).length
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
                <button
                  className="icon"
                  aria-label={`New tab in ${profile.name}`}
                  onClick={() => window.snowy.open(NEW_TAB_URL, profile.id, groups[0]?.id ?? '', false)}
                >
                  <Plus size={14} />
                </button>
              </div>
              {!closed &&
                groups.map((group) => (
                  <div key={group.id} className="group">
                    <div className="group-name">{group.name}</div>
                    {state.tabs
                      .filter((t) => t.groupId === group.id)
                      .map((tab) => (
                        <TabRow key={tab.id} tab={tab} active={tab.id === state.activeTabId} />
                      ))}
                  </div>
                ))}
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
      <Toast />
      <div className="switch">
        <button className={!state.devices && view === 'tabs' ? 'on' : ''} aria-label="Tabs" onClick={() => show('tabs')}>
          <Layers size={15} />
          Tabs
        </button>
        <button className={!state.devices && view === 'files' ? 'on' : ''} aria-label="Files" onClick={() => show('files')}>
          <Folder size={15} />
          Files
        </button>
        <button className={state.devices ? 'on' : ''} aria-label="Devices" onClick={() => window.snowy.setDevices(true)}>
          <Smartphone size={15} />
          Devices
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

function TabRow({ tab, active }: { tab: Tab; active: boolean }) {
  const port = localPort(tab.url)
  const where = port === null ? null : localLabel(port, tab.source)
  return (
    <div
      className={`tab${active ? ' active' : ''}${tab.sleeping ? ' sleeping' : ''}`}
      onClick={() => window.snowy.activate(tab.id)}
      onContextMenu={() => window.snowy.tabMenu(tab.id)}
    >
      {tab.sleeping ? (
        <Snowflake size={14} />
      ) : tab.favicon ? (
        <img src={tab.favicon} alt="" width={14} height={14} />
      ) : (
        <Globe size={14} />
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

function Toolbar({ state, active, profileId }: { state: AppState; active: Tab | undefined; profileId: string }) {
  const key = active ? `${active.id}|${active.url}` : ''
  const [draft, setDraft] = useState(shownAddress(active))
  const [draftKey, setDraftKey] = useState(key)
  if (draftKey !== key) {
    setDraftKey(key)
    setDraft(shownAddress(active))
  }
  const closedCount = state.closedCount[profileId] ?? 0
  const filePath = active ? localPath(active.url) : null

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (active) window.snowy.navigate(active.id, draft)
    else window.snowy.open(draft, profileId, state.groups.find((g) => g.profileId === profileId)?.id ?? '', false)
  }

  return (
    <header className="toolbar">
      <button className="icon" aria-label="Back" disabled={!active} onClick={() => active && window.snowy.back(active.id)}>
        <ArrowLeft size={16} />
      </button>
      <button className="icon" aria-label="Forward" disabled={!active} onClick={() => active && window.snowy.forward(active.id)}>
        <ArrowRight size={16} />
      </button>
      <button className="icon" aria-label="Reload" disabled={!active} onClick={() => active && window.snowy.reload(active.id)}>
        <RotateCw size={16} />
      </button>
      {state.inspect.phase === 'off' ? (
        <form className="address" onSubmit={submit}>
          <input
            value={draft}
            spellCheck={false}
            placeholder="Search or enter address"
            onChange={(e) => setDraft(e.target.value)}
            onFocus={(e) => e.target.select()}
          />
        </form>
      ) : (
        <InspectBar inspect={state.inspect} />
      )}
      <InspectButton inspect={state.inspect} disabled={!active || state.home} />
      {filePath && (
        <button className="reopen" onClick={() => window.snowy.reveal(filePath)}>
          <FolderSearch size={14} />
          Show in Finder
        </button>
      )}
      <RecordButton recording={state.recording} canRecord={active !== undefined} />
      <button
        className="reopen"
        disabled={closedCount === 0}
        onClick={() => window.snowy.reopen(profileId, 5)}
      >
        <Undo2 size={14} />
        Reopen
        <span className="count">{closedCount}</span>
      </button>
    </header>
  )
}
