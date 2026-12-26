import { useState } from 'react'
import { Globe, LoaderCircle, Volume2, VolumeX } from 'lucide-react'
import type { Tab } from '../shared/types'

/** The icon of a page, or a globe when it has none or its picture does not load. */
export function Favicon({ tab, size }: { tab: Tab; size: number }) {
  const [broken, setBroken] = useState<string | null>(null)
  return tab.favicon && tab.favicon !== broken ? (
    <img src={tab.favicon} alt="" width={size} height={size} draggable={false} onError={() => setBroken(tab.favicon)} />
  ) : (
    <Globe size={size} />
  )
}

/** A pinned tab: its icon alone. A sleeping one keeps the icon, dimmed, so the row stays readable. */
export default function PinnedTab({ tab, active }: { tab: Tab; active: boolean }) {
  const name = tab.title || tab.url
  return (
    <>
      <button
        className={`pin${active ? ' active' : ''}${tab.sleeping ? ' sleeping' : ''}`}
        aria-label={name}
        aria-current={active ? 'page' : undefined}
        title={name}
        onClick={() => window.snowy.activate(tab.id)}
        onContextMenu={() => window.snowy.tabMenu(tab.id)}
      >
        {tab.loading ? <LoaderCircle size={16} className="spin" aria-label="Loading" /> : <Favicon tab={tab} size={16} />}
      </button>
      {tab.audible && (
        <button
          className="icon pin-sound"
          aria-label={tab.muted ? 'Unmute tab' : 'Mute tab'}
          onClick={() => window.snowy.setTabMuted(tab.id, !tab.muted)}
        >
          {tab.muted ? <VolumeX size={11} /> : <Volume2 size={11} />}
        </button>
      )}
    </>
  )
}
