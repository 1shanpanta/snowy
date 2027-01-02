import { chapterAt, chapterCenter } from './chapters'

const tour = document.querySelector<HTMLElement>('#tour')!
const stage = tour.querySelector<HTMLElement>('.stage')!
const buttons = [...tour.querySelectorAll('button')]
const captions = tour.querySelectorAll('p')

function show(step: number) {
  if (tour.dataset.step === String(step)) return
  tour.dataset.step = String(step)
  buttons.forEach((button, i) => {
    button.setAttribute('aria-pressed', String(i === step))
    captions[i].hidden = i !== step
  })
}

function progress() {
  if (!distance) return
  const offset = pin - tour.getBoundingClientRect().top
  show(chapterAt(offset, distance, buttons.length))
}

// A short screen or reduced motion removes the extra scroll distance.
let distance = 0
let pin = 0
function measure() {
  distance = tour.offsetHeight - stage.offsetHeight
  pin = parseFloat(getComputedStyle(stage).top)
  progress()
}

buttons.forEach((button, i) => button.addEventListener('click', () => {
  if (!distance) return show(i)
  const start = scrollY + tour.getBoundingClientRect().top - pin
  scrollTo({ top: start + chapterCenter(i, distance, buttons.length) })
}))

show(0)
new ResizeObserver(measure).observe(tour)
addEventListener('scroll', progress, { passive: true })
addEventListener('resize', measure)
