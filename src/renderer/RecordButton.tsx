import { Circle, Square } from 'lucide-react'
import { formatElapsed, type Recording } from '../shared/recording'
import './record.css'

/** Starts or stops the tab recording. While it runs the button is red and shows the elapsed time. */
export default function RecordButton({ recording, canRecord }: { recording: Recording | null; canRecord: boolean }) {
  return (
    <button
      className={`reopen record${recording ? ' on' : ''}`}
      disabled={!recording && !canRecord}
      aria-label={recording ? 'Stop recording' : 'Record tab'}
      title={recording ? 'Stop recording (Cmd+Option+R)' : 'Record this tab (Cmd+Option+R)'}
      onClick={() => window.snowy.toggleRecording()}
    >
      {recording ? <Square size={12} fill="currentColor" /> : <Circle size={14} />}
      {recording ? <span className="record-time">{formatElapsed(recording.seconds)}</span> : <span className="label">Record</span>}
    </button>
  )
}
