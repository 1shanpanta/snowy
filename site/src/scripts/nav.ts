function watchNavigation(header: HTMLElement, footerRow: Element) {
  const links = Array.from(header.querySelectorAll<HTMLAnchorElement>('nav a'))
  const sections = links.map(link => document.getElementById(link.hash.slice(1)))
  let observer: IntersectionObserver
  let marker: number

  function highlightSection() {
    const atEnd = footerRow.getBoundingClientRect().bottom <= innerHeight
    const active = atEnd ? sections.at(-1) :
      sections.findLast(section => section && section.getBoundingClientRect().top <= marker)
    links.forEach((link, i) => {
      if (sections[i] === active) link.setAttribute('aria-current', 'location')
      else link.removeAttribute('aria-current')
    })
  }

  function watchSections() {
    observer?.disconnect()
    const top = header.offsetHeight
    marker = Math.max(top + 48, Math.min(380, Math.round(innerHeight * .4)))
    observer = new IntersectionObserver(highlightSection, {
      rootMargin: `-${top}px 0px ${marker - innerHeight}px 0px`,
    })
    for (const section of sections) {
      if (section) observer.observe(section)
    }
  }

  watchSections()
  window.addEventListener('resize', watchSections)
  new IntersectionObserver(highlightSection, { threshold: 1 }).observe(footerRow)
}

const header = document.querySelector('header')
const footerRow = document.querySelector('footer .bottom')
if (header && footerRow && document.getElementById('features')) {
  watchNavigation(header, footerRow)
}
