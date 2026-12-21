import { fitInside, RECORD_BITRATE } from '../shared/recording'

const api = window.snowyRecorder
const canvas = document.createElement('canvas')
const context = canvas.getContext('2d')
let recorder: MediaRecorder | null = null
let track: CanvasCaptureMediaStreamTrack | null = null
// Frames and chunks go through one chain each, so they keep their order.
let drawing: Promise<void> = Promise.resolve()
let sending: Promise<void> = Promise.resolve()

/** The first frame sets the video size. A later frame of another shape is centered inside it. */
function begin(width: number, height: number): void {
  canvas.width = width
  canvas.height = height
  // A frame is added only when requestFrame runs, so the video follows the capture pace.
  const stream = canvas.captureStream(0)
  track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack
  recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: RECORD_BITRATE })
  recorder.ondataavailable = ({ data }) => {
    sending = sending.then(async () => api.chunk(new Uint8Array(await data.arrayBuffer())))
  }
  recorder.onstop = () => {
    void sending.then(() => api.finished())
  }
  recorder.start(1000)
}

async function draw(jpeg: Uint8Array<ArrayBuffer>, width: number, height: number): Promise<void> {
  if (!context) throw new Error('canvas has no 2d context')
  if (!recorder) begin(width, height)
  const bitmap = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }))
  const box = fitInside(bitmap, canvas)
  context.fillStyle = '#000'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, box.x, box.y, box.width, box.height)
  bitmap.close()
  track?.requestFrame()
}

const fail = (error: unknown) => api.failed(error instanceof Error ? error.message : String(error))

api.onFrame((jpeg, width, height) => {
  drawing = drawing.then(() => draw(jpeg, width, height)).catch(fail)
})

api.onStop(() => {
  void drawing.then(() => (recorder && recorder.state !== 'inactive' ? recorder.stop() : api.finished()))
})
