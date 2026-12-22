import { fitInside, RECORD_BITRATE, RECORD_FPS } from '../shared/recording'

// H.264 High profile at level 5.1, which holds a frame of any page shape.
const CODEC = 'avc1.640033'
// A key frame every 5 seconds, so a player can seek.
const KEY_EVERY = RECORD_FPS * 5

const api = window.snowyRecorder
const canvas = document.createElement('canvas')
const context = canvas.getContext('2d')
let encoder: VideoEncoder | null = null
let frames = 0
// Frames go through one chain, so they keep their order.
let drawing: Promise<void> = Promise.resolve()

/** The first frame sets the video size. A later frame of another shape is centered inside it. */
function begin(width: number, height: number): VideoEncoder {
  canvas.width = width
  canvas.height = height
  const video = new VideoEncoder({
    output: (chunk, metadata) => {
      const description = metadata?.decoderConfig?.description
      if (description) {
        const avcC = ArrayBuffer.isView(description) ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength) : new Uint8Array(description)
        api.format({ width, height, avcC })
      }
      const data = new Uint8Array(chunk.byteLength)
      chunk.copyTo(data)
      api.sample({ data, atMs: chunk.timestamp / 1000, key: chunk.type === 'key' })
    },
    error: (error) => api.failed(error.message)
  })
  video.configure({
    codec: CODEC,
    width,
    height,
    bitrate: RECORD_BITRATE,
    framerate: RECORD_FPS,
    // No frame reordering, so the frames come out in the order they show.
    latencyMode: 'realtime',
    // Length-prefixed frames and a separate `avcC`, the form an MP4 holds.
    avc: { format: 'avc' }
  })
  return video
}

async function draw(jpeg: Uint8Array<ArrayBuffer>, width: number, height: number, atMs: number): Promise<void> {
  if (!context) throw new Error('canvas has no 2d context')
  encoder ??= begin(width, height)
  const bitmap = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }))
  const box = fitInside(bitmap, canvas)
  context.fillStyle = '#000'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, box.x, box.y, box.width, box.height)
  bitmap.close()
  const frame = new VideoFrame(canvas, { timestamp: atMs * 1000 })
  encoder.encode(frame, { keyFrame: frames++ % KEY_EVERY === 0 })
  frame.close()
}

const fail = (error: unknown) => api.failed(error instanceof Error ? error.message : String(error))

api.onFrame((jpeg, width, height, atMs) => {
  drawing = drawing.then(() => draw(jpeg, width, height, atMs)).catch(fail)
})

api.onStop(() => {
  // The flush ends after the last sample is out.
  void drawing
    .then(() => encoder?.flush())
    .then(() => api.finished())
    .catch(fail)
})
