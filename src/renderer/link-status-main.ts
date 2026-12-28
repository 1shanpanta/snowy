import './colors.css'
import './link-status.css'
import { fitAddress, fitSite } from '../shared/link-status'
import type { LinkStatusData } from '../shared/types'
import { colorVars } from './colors'

const status = document.getElementById('status')!
const [text, site, rest] = ['.text', '.site', '.rest'].map((part) => status.querySelector<HTMLElement>(part)!)
let data: LinkStatusData | undefined

/** Measured in the page, because only the page knows how wide each letter is. */
function draw(): void {
  if (!data) return
  for (const [name, value] of Object.entries(colorVars(data.colors))) status.style.setProperty(name, String(value))
  status.classList.toggle('right', data.right)
  status.classList.toggle('notice', !!data.notice)
  status.hidden = false
  const put = (start: string, end: string): void => {
    site!.textContent = start
    rest!.textContent = end
  }
  const fits = () => text!.scrollWidth <= text!.clientWidth
  const { rest: words } = data
  if (data.notice) return put(fitSite(data.site, (start) => (put(start, words), fits())), words)
  const cut = fitAddress(data, (address) => (put('', address), fits()))
  put(cut.site, cut.rest)
}

window.snowyLinkStatus.onStatus((next) => {
  data = next
  draw()
})
// The window takes its new width after the address has arrived.
window.addEventListener('resize', draw)
