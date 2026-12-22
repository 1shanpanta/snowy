import { BrowserWindow, ipcMain, type WebContents } from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { RECORD_MAX_WIDTH, type Recording, type VideoFormat, type VideoSample } from '../shared/recording'
import { uniquePath } from './downloads-plan'
import { mp4 } from './mp4'
import { delayToNextFrame, hostLabel, limitReached, recordingName, scaledSize } from './recording-plan'

const JPEG_QUALITY = 85

export type RecorderDeps = {
  recordingsDir(): string
  /** The recording ended. `path` is the saved file, or null when nothing could be saved. */
  onSaved(path: string | null): void
  /** The elapsed time or the phase changed, so the window needs new state. */
  onChange(): void
}

type Take = {
  wc: WebContents
  tabId: string
  host: string
  startedAt: number
  encoder: BrowserWindow
  format: VideoFormat | null
  samples: VideoSample[]
  bytes: number
  seconds: number
  /** Resolves when the encoder page has sent every sample, or when it is gone. */
  finished: Promise<void>
  finish: () => void
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Records one tab to an MP4 file with no outside tool. Main takes a frame of the page 8 times a
 * second, shrinks it and sends it to a hidden page that encodes it with VideoEncoder. A frame
 * comes from `capturePage`, not from a frame subscription: a subscription gives nothing for a
 * hidden tab, and `capturePage` works for one. No debugger attaches, so an agent action on the
 * same tab never collides with it.
 */
export class Recorder {
  private take: Take | null = null
  private phase: 'idle' | 'starting' | 'recording' | 'finishing' = 'idle'
  private ending: Promise<void> = Promise.resolve()
  /** Settles when a start is over, so a stop that comes during it has something to wait for. */
  private opening: Promise<Take | null> = Promise.resolve(null)
  private cancelled = false
  private readonly stopOnTabGone = () => void this.stop()

  constructor(private deps: RecorderDeps) {}

  /** True from the start until the file is saved. A second recording waits for that. */
  get busy(): boolean {
    return this.phase !== 'idle'
  }

  state(): Recording | null {
    return this.phase === 'recording' && this.take ? { tabId: this.take.tabId, seconds: this.take.seconds } : null
  }

  async start(wc: WebContents, tabId: string): Promise<void> {
    if (this.busy) return
    this.phase = 'starting'
    this.cancelled = false
    this.opening = this.prepare(wc, tabId)
    const take = await this.opening
    if (take) await this.capture(take)
  }

  /** The take that now records, or null when the start failed or was called off. */
  private async prepare(wc: WebContents, tabId: string): Promise<Take | null> {
    let take: Take
    try {
      take = await this.open(wc, tabId)
    } catch (error) {
      console.error('snowy: recording start', error)
      this.phase = 'idle'
      this.deps.onSaved(null)
      return null
    }
    if (this.cancelled || wc.isDestroyed()) {
      take.encoder.destroy()
      this.phase = 'idle'
      return null
    }
    wc.once('destroyed', this.stopOnTabGone)
    this.take = take
    this.phase = 'recording'
    this.deps.onChange()
    return take
  }

  /** Ends the recording and saves the file. The promise resolves when the file is on disk. */
  stop(): Promise<void> {
    if (this.phase === 'starting') {
      this.cancelled = true
      return this.opening.then(() => undefined)
    }
    if (this.phase === 'finishing') return this.ending
    const take = this.take
    if (this.phase !== 'recording' || !take) return Promise.resolve()
    this.phase = 'finishing'
    this.ending = this.finish(take)
    return this.ending
  }

  private async finish(take: Take): Promise<void> {
    const elapsed = Date.now() - take.startedAt
    this.deps.onChange()
    if (!take.wc.isDestroyed()) take.wc.off('destroyed', this.stopOnTabGone)
    if (!take.encoder.isDestroyed()) take.encoder.webContents.send('recorder:stop')
    await take.finished
    if (!take.encoder.isDestroyed()) take.encoder.destroy()
    let saved: string | null = null
    try {
      saved = await this.save(take, elapsed)
    } catch (error) {
      console.error('snowy: recording save', error)
    }
    this.take = null
    this.phase = 'idle'
    this.deps.onSaved(saved)
    this.deps.onChange()
  }

  private async open(wc: WebContents, tabId: string): Promise<Take> {
    // Read now: the tab can close while the encoder loads.
    const host = hostLabel(wc.getURL())
    // No parent window: closing the main window must not kill the encoder before the file is saved.
    const encoder = new BrowserWindow({
      show: false,
      focusable: false,
      skipTaskbar: true,
      webPreferences: {
        preload: join(__dirname, '../preload/recorder.js'),
        sandbox: true,
        contextIsolation: true,
        // The encoder is never visible, and throttling would slow its timers and its video encoder.
        backgroundThrottling: false
      }
    })
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    try {
      if (devUrl) await encoder.loadURL(`${devUrl}/recorder.html`)
      else await encoder.loadFile(join(__dirname, '../renderer/recorder.html'))
    } catch (error) {
      encoder.destroy()
      throw error
    }
    let finish = () => {}
    const finished = new Promise<void>((resolve) => (finish = resolve))
    const take: Take = {
      wc,
      tabId,
      host,
      startedAt: Date.now(),
      encoder,
      format: null,
      samples: [],
      bytes: 0,
      seconds: 0,
      finished,
      finish
    }
    this.listen(take)
    return take
  }

  /** Takes only what the encoder page sends. Another window cannot feed or end a recording. */
  private listen(take: Take): void {
    const mine = (sender: WebContents) => !take.encoder.isDestroyed() && sender === take.encoder.webContents
    const onFormat = (e: { sender: WebContents }, format: Partial<VideoFormat> | undefined) => {
      if (!mine(e.sender)) return
      const { width, height, avcC } = format ?? {}
      if (typeof width !== 'number' || typeof height !== 'number' || !(avcC instanceof Uint8Array)) return
      take.format = { width, height, avcC }
    }
    const onSample = (e: { sender: WebContents }, sample: Partial<VideoSample> | undefined) => {
      if (!mine(e.sender)) return
      const { data, atMs, key } = sample ?? {}
      if (!(data instanceof Uint8Array) || typeof atMs !== 'number' || typeof key !== 'boolean') return
      take.samples.push({ data, atMs, key })
      take.bytes += data.byteLength
    }
    let complete = false
    const onFinished = (e: { sender: WebContents }) => {
      if (!mine(e.sender)) return
      complete = true
      take.finish()
    }
    // A broken encoder gives a broken file, so the recording ends and reports a failure.
    const broken = () => {
      take.samples = []
      take.finish()
      if (this.take === take) void this.stop()
    }
    const onFailed = (e: { sender: WebContents }, message: unknown) => {
      if (!mine(e.sender)) return
      console.error('snowy: recording encoder', message)
      broken()
    }
    // The page also closes after a normal end, when the file is complete.
    const gone = () => {
      if (!complete) broken()
    }
    ipcMain.on('recorder:format', onFormat)
    ipcMain.on('recorder:sample', onSample)
    ipcMain.on('recorder:finished', onFinished)
    ipcMain.on('recorder:failed', onFailed)
    void take.finished.then(() => {
      ipcMain.off('recorder:format', onFormat)
      ipcMain.off('recorder:sample', onSample)
      ipcMain.off('recorder:finished', onFinished)
      ipcMain.off('recorder:failed', onFailed)
    })
    // A dead encoder page ends the wait, so stop never hangs.
    take.encoder.once('closed', gone)
    take.encoder.webContents.once('render-process-gone', gone)
  }

  /** One frame per slot, until the user stops, the tab goes away or a limit is reached. */
  private async capture(take: Take): Promise<void> {
    const live = () => this.take === take && this.phase === 'recording'
    while (live()) {
      await sleep(delayToNextFrame(take.startedAt, Date.now()))
      if (!live() || take.wc.isDestroyed()) return
      await this.frame(take, live)
      const seconds = Math.floor((Date.now() - take.startedAt) / 1000)
      if (seconds !== take.seconds && live()) {
        take.seconds = seconds
        this.deps.onChange()
      }
      if (live() && limitReached(Date.now() - take.startedAt, take.bytes)) return this.stop()
    }
  }

  /** A failed capture drops that one frame. The video keeps its last picture for that slot. */
  private async frame(take: Take, live: () => boolean): Promise<void> {
    try {
      const image = await take.wc.capturePage(undefined, { stayHidden: true, stayAwake: true })
      // The recording may have ended while the capture ran. The encoder takes no frame after its stop.
      if (image.isEmpty() || !live()) return
      const { width, height } = image.getSize()
      const target = scaledSize(width, height, RECORD_MAX_WIDTH)
      const small = target.width < width ? image.resize({ width: target.width, height: target.height, quality: 'good' }) : image
      take.encoder.webContents.send('recorder:frame', small.toJPEG(JPEG_QUALITY), target.width, target.height, Date.now() - take.startedAt)
    } catch (error) {
      console.error('snowy: recording frame', error)
    }
  }

  private async save(take: Take, elapsedMs: number): Promise<string | null> {
    if (!take.format || take.samples.length === 0) return null
    const dir = this.deps.recordingsDir()
    mkdirSync(dir, { recursive: true })
    const path = uniquePath(dir, recordingName(take.host, new Date(take.startedAt)), existsSync)
    // The flag fails on an existing file, so a recording never overwrites one.
    await writeFile(path, mp4(take.format, take.samples, elapsedMs), { flag: 'wx' })
    return path
  }
}
