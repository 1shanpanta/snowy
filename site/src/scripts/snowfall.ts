interface SnowDot {
  x: number
  y: number
  radius: number
  fall: number
  opacity: number
  phase: number
}

function startSnowfall(ctx: CanvasRenderingContext2D, control: HTMLButtonElement) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const layers = [
    {density: 155, radius: .95, fall: 12, alpha: .36},
    {density: 58, radius: 1.55, fall: 26, alpha: .45},
    {density: 16, radius: 2.6, fall: 46, alpha: .32}
  ]
  let width: number, height: number
  let flakes: SnowDot[] = []
  let paused = false, visible = false
  let frame = 0, last = 0, elapsed = 0

  function sizeScene() {
    width = ctx.canvas.clientWidth
    height = ctx.canvas.clientHeight
    const dpi = window.devicePixelRatio || 1
    ctx.canvas.width = width*dpi
    ctx.canvas.height = height*dpi
    ctx.scale(dpi, dpi)
    ctx.fillStyle = '#eff8ff'
    flakes = []
    for (const layer of layers) {
      const count = Math.ceil(layer.density * (width*height/1000000)**.79)
      for (let i = 0; i < count; i++) {
        flakes.push({
          x: Math.random()*width, y: Math.random()*height,
          radius: layer.radius*(.8+Math.random()*.45),
          fall: layer.fall*(.68+Math.random()*.7),
          opacity: layer.alpha*(.38+Math.random()*.62),
          phase: Math.random()*6.28
        })
      }
    }
    draw(0)
  }
  function draw(dt: number) {
    elapsed += dt
    ctx.clearRect(0, 0, width, height)
    for (const f of flakes) {
      const drift = .16*Math.sin(elapsed*.55) + .24*Math.cos(f.phase+elapsed*.92)
      f.x += drift*f.fall*dt
      f.y += f.fall*dt
      if (f.y > height+8) f.y = -8
      if (f.x < -8) f.x = width+8
      if (f.x > width+8) f.x = -8
      ctx.globalAlpha = f.opacity
      ctx.beginPath()
      ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  function tick(now: number) {
    draw(Math.min(.05, (now-last)/1000))
    last = now
    frame = requestAnimationFrame(tick)
  }

  function sync() {
    cancelAnimationFrame(frame)
    control.disabled = motion.matches || !visible
    control.classList.toggle('paused', paused)
    control.title = motion.matches ? 'Reduced motion' : paused ? 'Resume snowfall' : 'Pause snowfall'
    control.setAttribute('aria-label', control.title)
    if (document.hidden || control.disabled || paused) return
    last = performance.now()
    frame = requestAnimationFrame(tick)
  }
  control.addEventListener('click', () => {
    paused = !paused
    sync()
  })

  let resize: number
  window.addEventListener('resize', () => {
    clearTimeout(resize)
    resize = window.setTimeout(sizeScene, 100)
  })
  document.addEventListener('visibilitychange', sync)
  motion.addEventListener('change', sync)
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    sync()
  }).observe(ctx.canvas)
  sizeScene()
}

const ctx = document.querySelector<HTMLCanvasElement>('#snow')?.getContext('2d')
const control = document.querySelector<HTMLButtonElement>('#snow-control')
if (ctx && control) startSnowfall(ctx, control)
