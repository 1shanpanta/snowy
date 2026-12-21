import { useState, useSyncExternalStore, type FormEvent } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Globe,
  Pause,
  Plus,
  RotateCw,
  Snowflake,
  Undo2,
  X
} from 'lucide-react'
import type { AppState, Tab } from '../shared/types'
import { NEW_TAB_URL } from '../shared/url'
import { getSnapshot, subscribe } from './state'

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
    </div>
  )
}

function Sidebar({ state }: { state: AppState }) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  return (
    <aside className="sidebar">
      <div className="sidebar-top" />
      <nav className="tree">
        {state.profiles.map((profile) => {
          const groups = state.groups.filter((g) => g.profileId === profile.id)
          const count = state.tabs.filter((t) => t.profileId === profile.id).length
          const closed = collapsed[profile.id] === true
          const Chevron = closed ? ChevronRight : ChevronDown
          return (
            <section key={profile.id}>
              <div className="profile">
                <button
                  className="profile-name"
                  onClick={() => setCollapsed({ ...collapsed, [profile.id]: !closed })}
                >
                  <Chevron size={14} />
                  {profile.name}
                  <span className="count">{count}</span>
                </button>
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
      </nav>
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
  return (
    <div
      className={`tab${active ? ' active' : ''}${tab.sleeping ? ' sleeping' : ''}`}
      onClick={() => window.snowy.activate(tab.id)}
    >
      {tab.sleeping ? (
        <Snowflake size={14} />
      ) : tab.favicon ? (
        <img src={tab.favicon} alt="" width={14} height={14} />
      ) : (
        <Globe size={14} />
      )}
      <span className="title">{tab.title || tab.url}</span>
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

function Toolbar({ state, active, profileId }: { state: AppState; active: Tab | undefined; profileId: string }) {
  const key = active ? `${active.id}|${active.url}` : ''
  const [draft, setDraft] = useState(active?.url ?? '')
  const [draftKey, setDraftKey] = useState(key)
  if (draftKey !== key) {
    setDraftKey(key)
    setDraft(active?.url ?? '')
  }
  const closedCount = state.closedCount[profileId] ?? 0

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
      <form className="address" onSubmit={submit}>
        <input
          value={draft}
          spellCheck={false}
          placeholder="Search or enter address"
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.target.select()}
        />
      </form>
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
