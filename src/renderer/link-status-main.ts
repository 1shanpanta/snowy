import './colors.css'
import './link-status.css'
import { colorVars } from './colors'

const status = document.getElementById('status')!
const [site, path, tail] = ['.site bdi', '.path', '.tail bdi'].map((part) => status.querySelector(part)!)

window.snowyLinkStatus.onStatus((data) => {
  for (const [name, value] of Object.entries(colorVars(data.colors))) status.style.setProperty(name, String(value))
  site!.textContent = data.site
  path!.textContent = data.path
  tail!.textContent = data.tail
  status.classList.toggle('right', data.right)
  status.hidden = false
})
