import type { AtlasNode } from './atlas.ts'

export interface FieldImage {
  url: string
  source: string
}

// Derive every cutout from the original field. Keep the survey, angular
// size and ICRS centre fixed even when a different archive serves the image.
export function fieldImages (url: string): FieldImage[] {
  const original = { url, source: '' }
  if (!url.startsWith('https://')) return [original]
  const { hostname, searchParams: q } = new URL(url)
  const ra = q.get('ra'), dec = q.get('dec')
  if (!ra || !dec) return [original]
  if (hostname === 'skyserver.sdss.org') {
    // SkyServer gives arcseconds per pixel. HiPS requires degrees across.
    const width = Number(q.get('width'))
    const fov = width * Number(q.get('scale')) / 3600
    const field = 'https://alasky.cds.unistra.fr/hips-image-services/hips2fits?hips=CDS%2FP%2FSDSS9%2Fcolor' +
      '&width=' + width + '&height=' + width + '&fov=' + fov + '&projection=TAN&coordsys=icrs&ra=' + ra + '&dec=' + dec + '&format=jpg'
    return [
      { url: field, source: 'SDSS DR9 · Optical via CDS' },
      { url, source: 'SDSS · Optical via SkyServer' }
    ]
  }
  if (hostname === 'alasky.cds.unistra.fr' && q.get('hips') === 'CDS/P/2MASS/color') {
    const arcmin = Number(q.get('fov')) * 60
    const fields = [{ url, source: '2MASS · Infrared via CDS' }]
    // IRSA Finder Chart supplies the native single-band image for this
    // field. Never crop an oversized request to fit its 60 arcminute limit.
    if (arcmin >= .02 && arcmin <= 60) fields.push({
      url: 'https://irsa.ipac.caltech.edu/applications/finderchart/servlet/api?mode=getImage&RA=' + ra +
        '&DEC=' + dec + '&subsetsize=' + Number(arcmin.toFixed(4)) + '&file_type=png&survey=2MASS&twomass_bands=j&reproject=true&marker=false',
      source: '2MASS · J band via NASA/IPAC IRSA'
    })
    fields.push({ url: url.replace('://alasky.', '://alaskybis.'), source: '2MASS · Infrared via CDS mirror' })
    return fields
  }
  return [original]
}

export function freshRequest (url: string, attempt: number) {
  if (attempt === 1) return url
  if (!url.startsWith('https://')) return url + '?retry=' + attempt
  // Select a different ordering of the same parameters for each retry.
  // Even the shortest archive URL has five keys (120 distinct orderings).
  const endpoint = new URL(url)
  const remaining = [...endpoint.searchParams]
  endpoint.search = ''
  let index = attempt - 1
  while (remaining.length) {
    const choice = index % remaining.length
    index = Math.floor(index / remaining.length)
    const [entry] = remaining.splice(choice, 1)
    endpoint.searchParams.append(...entry)
  }
  return endpoint.href
}

// Keep the target identifiable while a survey is slow or offline. The reticle
// identifies the catalogue direction. It is deliberately not a simulated photo.
export function loadGalaxy (image: HTMLImageElement, galaxy: AtlasNode, url: string, redraw: () => void,
  preview?: string, onSource?: (field: FieldImage) => void) {
  let finder: HTMLElement | undefined
  let showFinder = false
  let attempt = 0
  let timer: number | undefined
  let deadline: number | undefined
  const pending = new Set<HTMLImageElement>()

  function status (caption: string, retry = false) {
    if (!showFinder || !image.isConnected || image.classList.contains('loaded')) return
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
    const message = document.createElement('span')
    message.textContent = preview ? caption : 'Catalogue position · ' + caption
    finder.replaceChildren(name, direction, message)
    if (retry) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = 'Retry image'
      button.onclick = start
      finder.append(button)
    }
  }

  function stop () {
    window.clearTimeout(timer)
    window.clearTimeout(deadline)
    for (const request of pending) request.removeAttribute('src')
    pending.clear()
  }

  function start () {
    if (!image.isConnected) return
    const token = ++attempt
    stop()
    const fields = fieldImages(url)
    let next = 0, best = fields.length
    const current = () => token === attempt && image.isConnected
    if (!preview || token > 1) status(preview ? 'Loading full image…' : 'Loading image…')
    deadline = window.setTimeout(() => {
      if (current()) status(preview ? 'Still loading the full image…' : 'Still waiting for the archive…', true)
    }, 24000)

    function request () {
      if (!current() || best < fields.length) return
      window.clearTimeout(timer)
      if (next === fields.length) {
        if (!pending.size) {
          window.clearTimeout(deadline)
          status(preview ? 'Full image unavailable' : 'Image unavailable', true)
        }
        return
      }
      const rank = next++, field = fields[rank]
      // Keep an existing preview visible. A slow primary can still replace
      // a fallback, but a late fallback must never replace the primary.
      const full = new Image()
      pending.add(full)
      full.decoding = 'async'
      full.referrerPolicy = 'no-referrer'
      full.src = freshRequest(field.url, token)
      if (next < fields.length) timer = window.setTimeout(request, 4000)
      full.decode().then(() => {
        pending.delete(full)
        if (!current() || rank >= best) return
        best = rank
        window.clearTimeout(timer)
        window.clearTimeout(deadline)
        if (rank === 0) stop()
        image.src = full.src
        if (field.source) onSource?.(field)
      }, () => {
        if (pending.delete(full) && current()) request()
      })
    }
    request()
  }

  image.decoding = 'async'
  image.referrerPolicy = 'no-referrer'
  image.onload = () => {
    if (!image.isConnected) return
    redraw()
    if (preview && image.getAttribute('src') === preview) {
      image.dataset.resolution = 'preview'
      return
    }
    image.dataset.resolution = 'full'
    image.classList.add('loaded')
    finder?.remove()
  }
  if (preview) image.src = preview
  return (selected: boolean) => {
    showFinder = selected
    start()
  }
}
