import { CircleAlert, FolderSearch, X } from 'lucide-react'
import type { DownloadToast as Toast } from '../shared/types'
import './toast.css'

/** Sits over the sidebar, because page views cover the page area. It never takes focus. */
export default function DownloadToast({ toast }: { toast: Toast | null }) {
  if (!toast) return null
  return (
    <div className="toast" role="status" aria-live="polite">
      {toast.ok ? null : <CircleAlert size={14} />}
      <span className="toast-text">
        {toast.ok ? (toast.by ? `${toast.by} downloaded` : 'Downloaded') : 'Download failed'}
        <b>{toast.name}</b>
      </span>
      {toast.ok && (
        <button className="toast-show" onClick={() => window.snowy.reveal(toast.path)}>
          <FolderSearch size={14} />
          Show in Finder
        </button>
      )}
      <button className="icon" aria-label="Dismiss" onClick={() => window.snowy.dismissToast(toast.id)}>
        <X size={14} />
      </button>
    </div>
  )
}
