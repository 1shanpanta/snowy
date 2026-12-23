import { contextBridge } from 'electron'

// Main and the preloads are checked without the browser types.
declare const window: { print: () => void }
declare const HTMLIFrameElement: { prototype: object }

// A page of an agent tab must not open the print window of macOS over the user's work. Electron has no switch
// for this. The page gets nothing else from here. Cmd+P does not go through the page, so it still prints.
contextBridge.executeInMainWorld({
  func: () => {
    const off = () => undefined
    window.print = off
    // A frame the page makes itself has no preload yet, and many sites print a hidden one.
    const { get } = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow')!
    Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
      configurable: true,
      enumerable: true,
      get() {
        const frame = get!.call(this)
        try {
          frame.print = off
        } catch {
          // A frame of another site. Its own preload does this.
        }
        return frame
      }
    })
  }
})
