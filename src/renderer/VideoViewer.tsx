import { useEffect, useRef, useState } from 'react'
import { ChevronsLeft, ChevronsRight, Pause, Play, StepBack, StepForward } from 'lucide-react'
import { DEFAULT_FPS, estimateFps, formatClock, nameOfUrl, SPEEDS, stepTime, type FrameInfo } from '../shared/video'

/** A follower that strays this far from the first video while playing is pulled back. */
const DRIFT_S = 0.12
const BIG_STEP = 10

/** One video, or two side by side. One control bar drives them all, and the first video leads. */
export default function VideoViewer({ sources }: { sources: string[] }) {
  const refs = useRef<(HTMLVideoElement | null)[]>([])
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [rate, setRate] = useState(1)
  const [fps, setFps] = useState(DEFAULT_FPS)
  const [failed, setFailed] = useState<boolean[]>(() => sources.map(() => false))

  // A video that failed stays paused for ever, so it neither leads nor follows.
  const videos = () => refs.current.filter((video): video is HTMLVideoElement => video !== null && !video.error)
  /** The index of the video that leads, or -1 when none can play. */
  const leadAt = failed.indexOf(false)

  // Frame callbacks belong to the video element, so this syncs React with it: the clock and the
  // frame rate the file reports.
  useEffect(() => {
    const lead = refs.current[leadAt]
    if (!lead) return
    let last: FrameInfo | null = null
    let handle = 0
    const onFrame = (_now: number, meta: VideoFrameCallbackMetadata) => {
      const info = { mediaTime: meta.mediaTime, presentedFrames: meta.presentedFrames }
      setTime(info.mediaTime)
      const measured = last ? estimateFps(last, info) : null
      if (measured) setFps((current) => (Math.abs(current - measured) > 0.01 ? measured : current))
      last = info
      handle = lead.requestVideoFrameCallback(onFrame)
    }
    handle = lead.requestVideoFrameCallback(onFrame)
    return () => lead.cancelVideoFrameCallback(handle)
  }, [leadAt])

  /** While playing, a follower that strays from the first video is pulled back, and one that stopped is restarted. */
  const keepInStep = () => {
    const [lead, ...followers] = videos()
    if (!lead || lead.paused) return
    for (const follower of followers) {
      if (lead.currentTime >= follower.duration) continue
      if (Math.abs(follower.currentTime - lead.currentTime) > DRIFT_S) follower.currentTime = lead.currentTime
      if (follower.paused) follower.play().catch(() => undefined)
    }
  }

  const togglePlay = () => {
    if (!videos()[0]?.paused) {
      for (const video of videos()) video.pause()
      return
    }
    // A pause during play() rejects it, and a file that cannot play is reported by the video's error event.
    for (const video of videos()) video.play().catch(() => undefined)
  }

  const seek = (seconds: number) => {
    for (const video of videos()) video.currentTime = seconds
    setTime(seconds)
  }

  const step = (frames: number) => {
    const lead = videos()[0]
    if (!lead) return
    for (const video of videos()) video.pause()
    seek(stepTime(lead.currentTime, frames, fps, lead.duration))
  }

  const changeRate = (next: number) => {
    setRate(next)
    for (const video of videos()) video.playbackRate = next
  }

  // The window owns the keyboard, so keys work whatever has focus. A speed menu keeps its own arrows.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLSelectElement) return
      if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault()
        togglePlay()
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        step((e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? BIG_STEP : 1))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [fps])

  const names = sources.map(nameOfUrl)
  return (
    <main className="viewer">
      <title>{names.join(' vs ')}</title>
      <div className={`stage${sources.length > 1 ? ' two' : ''}`}>
        {sources.map((src, i) => (
          <figure key={`${i}:${src}`}>
            <video
              ref={(el) => {
                refs.current[i] = el
              }}
              src={src}
              muted={i !== leadAt}
              preload="auto"
              onClick={togglePlay}
              // A video that did not load has no duration, which must not erase the other one's.
              onLoadedMetadata={() => setDuration(Math.max(0, ...videos().map((video) => video.duration).filter(Number.isFinite)))}
              onTimeUpdate={() => i === leadAt && keepInStep()}
              onPlay={() => i === leadAt && setPlaying(true)}
              onPause={() => i === leadAt && setPlaying(false)}
              onEnded={() => i === leadAt && videos().forEach((video) => video.pause())}
              onError={() => setFailed((current) => current.map((was, j) => was || j === i))}
            />
            {failed[i] && <p className="failed">This file cannot be played here.</p>}
            <figcaption title={names[i]}>{names[i]}</figcaption>
          </figure>
        ))}
      </div>
      <div className="bar">
        <button aria-label="Back 10 frames" onClick={() => step(-BIG_STEP)}>
          <ChevronsLeft size={16} />
        </button>
        <button aria-label="Back one frame" onClick={() => step(-1)}>
          <StepBack size={16} />
        </button>
        <button className="play" aria-label={playing ? 'Pause' : 'Play'} onClick={togglePlay}>
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </button>
        <button aria-label="Forward one frame" onClick={() => step(1)}>
          <StepForward size={16} />
        </button>
        <button aria-label="Forward 10 frames" onClick={() => step(BIG_STEP)}>
          <ChevronsRight size={16} />
        </button>
        <input
          type="range"
          aria-label="Seek"
          min={0}
          max={duration}
          step="any"
          value={Math.min(time, duration)}
          onChange={(e) => seek(Number(e.target.value))}
        />
        <span className="clock">
          {formatClock(time)} / {formatClock(duration)}
        </span>
        <span className="frame">
          frame {Math.floor(time * fps + 1e-6)} at {Number(fps.toFixed(2))} fps
        </span>
        <select aria-label="Speed" value={rate} onChange={(e) => changeRate(Number(e.target.value))}>
          {SPEEDS.map((speed) => (
            <option key={speed} value={speed}>
              {speed}x
            </option>
          ))}
        </select>
      </div>
    </main>
  )
}
