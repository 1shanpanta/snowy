import './overlay.css'

const IDLE_FADE_MS = 2500
const GLOW_LINGER_MS = 900

const pointer = document.getElementById('pointer')!
const label = document.getElementById('label')!
const ripple = document.getElementById('ripple')!
const glow = document.getElementById('glow')!

let fadeTimer: number | undefined
let glowTimer: number | undefined

function wake(): void {
  pointer.classList.add('on')
  clearTimeout(fadeTimer)
  fadeTimer = window.setTimeout(() => pointer.classList.remove('on'), IDLE_FADE_MS)
}

function pulse(el: HTMLElement): void {
  el.classList.remove('go')
  void el.offsetWidth
  el.classList.add('go')
}

window.snowyOverlay.onEvent((event) => {
  if (event.kind === 'busy') {
    clearTimeout(glowTimer)
    if (event.on) glow.classList.add('on')
    else glowTimer = window.setTimeout(() => glow.classList.remove('on'), GLOW_LINGER_MS)
    return
  }
  wake()
  if (event.kind === 'move') {
    label.textContent = event.who
    // The arrow's tip sits 2 px inside its box.
    pointer.style.transform = `translate(${event.x - 2}px, ${event.y - 2}px)`
    ripple.style.transform = `translate(${event.x}px, ${event.y}px)`
  } else if (event.kind === 'click') {
    pulse(ripple)
  } else {
    pulse(label)
  }
})
