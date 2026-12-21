const motion = matchMedia('(prefers-reduced-motion: reduce)')

if (!motion.matches && 'IntersectionObserver' in window) {
  const reveal = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      reveal.unobserve(entry.target)
      if (!motion.matches && entry.boundingClientRect.top > 0) {
        entry.target.animate(
          [{ opacity: 0, translate: '0 .15em' }, { opacity: 1, translate: '0 0' }],
          { duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
        )
      }
    }
  })

  document.querySelectorAll('main section[id]').forEach(section => reveal.observe(section))
}
