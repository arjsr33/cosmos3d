import type { AtlasNode } from './atlas.ts'

// Keep the target identifiable while a survey is slow or offline. The reticle
// identifies the catalogue direction. It is deliberately not a simulated photo.
export function loadGalaxy (image: HTMLImageElement, galaxy: AtlasNode, url: string, redraw: () => void, preview?: string) {
  let finder: HTMLElement | undefined
  let showFinder = false
  let attempt = 0
  let complete = false
  let timer: number | undefined

  function current () {
    return image.isConnected && !complete
  }

  function status (retry: boolean) {
    if (!showFinder || !current() || image.classList.contains('loaded')) return
    if (!finder || !finder.isConnected) {
      finder = document.createElement('div')
      finder.className = 'field-finder'
      finder.setAttribute('role', 'status')
      image.after(finder)
    }
    const name = document.createElement('strong')
    name.textContent = galaxy.name
    const direction = document.createElement('span')
    direction.textContent = galaxy.ra != null
      ? 'RA ' + galaxy.ra.toFixed(4) + '°  ·  Dec ' + galaxy.dec.toFixed(4) + '°'
      : 'ℓ ' + galaxy.l.toFixed(3) + '°  ·  b ' + galaxy.b.toFixed(3) + '°'
    const caption = document.createElement('span')
    caption.textContent = retry ? 'Catalogue position · Image unavailable' : 'Catalogue position · Loading image…'
    finder.replaceChildren(name, direction, caption)
    if (retry) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = 'Retry image'
      button.onclick = () => start(true)
      finder.append(button)
    }
  }

  function start (retry = false) {
    if (!current()) return
    if (!preview || retry) status(false)
    const full = preview ? new Image() : image
    full.decoding = 'async'
    const failed = () => {
      if (!current()) return
      window.clearTimeout(timer)
      status(true)
    }
    // A delayed response can still succeed. Retrying invalidates its callbacks.
    const token = ++attempt
    window.clearTimeout(timer)
    timer = window.setTimeout(() => status(true), 12000)
    full.src = url
    full.decode().then(() => {
      if (!current() || token !== attempt) return
      // Keep the same element for the flight animation and its marker alignment.
      // The preview stays painted until the decoded full-size image is available.
      if (full !== image) image.src = full.src
      complete = true
      window.clearTimeout(timer)
      finder?.remove()
      image.classList.add('loaded')
    }, () => { if (token === attempt) failed() })
  }

  image.decoding = 'async'
  image.onload = () => {
    if (!image.isConnected) return
    redraw()
    image.classList.add('loaded')
    finder?.remove()
  }
  if (preview) image.src = preview
  return (selected: boolean) => {
    showFinder = selected
    start()
  }
}
