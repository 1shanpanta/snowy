import { statSync } from 'node:fs'
import { join } from 'node:path'
import { app, ipcMain, nativeImage, type NativeImage, type WebContents } from 'electron'
import { realInsideSync } from './files'

export type FileDragDeps = {
  /** True only for the app window. */
  fromChrome(sender: WebContents): boolean
  roots(): string[]
}

const DRAG_ICON_WIDTH = 64
let icon: NativeImage | undefined

/** The image under the pointer while dragging. It is made once and ready before a drag starts. */
const dragIcon = (): NativeImage =>
  (icon ??= nativeImage.createFromPath(join(app.getAppPath(), 'assets', 'icon-512.png')).resize({ width: DRAG_ICON_WIDTH }))

/**
 * Starts a native file drag, so a page's file input or drop zone takes the file like one from Finder.
 * The call runs inside the renderer's dragstart, because macOS ties a drag to the mouse event in progress.
 */
export function wireFileDrag(deps: FileDragDeps): void {
  ipcMain.on('files:drag', (e, path) => {
    if (!deps.fromChrome(e.sender) || typeof path !== 'string') return
    const real = realInsideSync(deps.roots(), path)
    if (!real || !statSync(real, { throwIfNoEntry: false })?.isFile()) return
    const image = dragIcon()
    // A missing icon file would make the drag fail inside the OS, so no drag starts.
    if (image.isEmpty()) return
    e.sender.startDrag({ file: real, icon: image })
  })
}
