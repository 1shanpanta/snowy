import { CircleAlert, FolderSearch, X } from 'lucide-react'
import type { DownloadToast as Toast } from '../shared/types'
import './toast.css'

function headline(toast: Toast): string {
  if (toast.recording) return toast.ok ? 'Recording saved' : 'Recording failed'
  if (toast.page) return toast.ok ? 'Page saved' : 'Could not save the page'
  if (!toast.ok) return 'Download failed'
  return toast.by ? `${toast.by} downloaded` : 'Downloaded'
}

/** Sits over the sidebar or the toolbar, because page views cover the page area. It never takes focus. */
export default function DownloadToast({ toast }: { toast: Toast | null }) {
  if (!toast) return null
  return (
    <div className="toast" role="status" aria-live="polite">
      {toast.ok ? null : <CircleAlert size={14} />}
      <span className="toast-text">
        {headline(toast)}
        {toast.name && <b>{toast.name}</b>}
      </span>
      <button className="icon" aria-label="Dismiss" onClick={() => window.snowy.dismissToast(toast.id)}>
        <X size={14} />
      </button>
      {toast.ok && (
        <button className="toast-show" onClick={() => window.snowy.reveal(toast.path)}>
          <FolderSearch size={14} />
          Show in Finder
        </button>
      )}
    </div>
  )
}
