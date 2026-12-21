import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { viewerSources } from '../shared/video'
import VideoViewer from './VideoViewer'
import './video.css'

const sources = viewerSources(location.search)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {sources ? (
      <VideoViewer sources={sources.b ? [sources.a, sources.b] : [sources.a]} />
    ) : (
      <p className="empty">Nothing to play. Open a video from the files panel.</p>
    )}
  </StrictMode>
)
