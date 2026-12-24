import { File, Info, Lock, Search, ShieldAlert, TriangleAlert, type LucideIcon } from 'lucide-react'
import { CONNECTION_TEXT, type Connection } from '../shared/connection'

const LOOKS: Record<Connection, { Icon: LucideIcon; words?: string }> = {
  secure: { Icon: Lock },
  insecure: { Icon: TriangleAlert, words: 'Not secure' },
  untrusted: { Icon: ShieldAlert, words: 'Not trusted' },
  local: { Icon: Info },
  file: { Icon: File }
}

/**
 * The left end of the address field. While the field holds other text than the address of the page
 * (`edited`), it says nothing about that page.
 */
export default function SiteButton({ connection, edited }: { connection: Connection; edited: boolean }) {
  if (edited) {
    return (
      <span className="site" aria-hidden="true">
        <Search size={13} />
      </span>
    )
  }
  const { Icon, words } = LOOKS[connection]
  return (
    <button
      // Not a submit button: Enter in the field must go to the address.
      type="button"
      className={words ? 'site warn' : 'site'}
      aria-label={CONNECTION_TEXT[connection]}
      title={CONNECTION_TEXT[connection]}
      onClick={(e) => {
        const { left, bottom } = e.currentTarget.getBoundingClientRect()
        window.snowy.siteMenu(left, bottom + 4)
      }}
    >
      <Icon size={13} />
      {words && <span className="words">{words}</span>}
    </button>
  )
}
