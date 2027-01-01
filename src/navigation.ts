import { canWarm, nextCatalogue, type Connection } from './catalogue-hints.ts'
import { sectionFor, sections } from './pages.tsx'
import { actions, navigation } from './view.ts'
import { SpaceRoutes, type Route, type Routes } from './routes.ts'
import { renderTrail, renderDirectory } from './ui.tsx'

const el = (id: string) => document.getElementById(id)!
type Prepare = (hash: string) => Promise<void> | undefined

// Keep the current scene usable while a deeper catalogue downloads. Only the
// last request may move the camera, including history navigation during a fetch.
export function createNavigation (routes: Routes, home: Route, prepare: Prepare) {
  const directory = el('spaceDirectory') as HTMLDialogElement
  let current: Route | null | undefined
  let lastView: Route | undefined
  let timer: number
  let version = 0
  let showingSection = false
  let pendingOut: string | undefined

  async function warm (hash: string) {
    const connection = (navigator as Navigator & { connection?: Connection }).connection
    if (!document.hidden && navigator.onLine && canWarm(connection)) {
      // A failed hint is silent. The normal navigation path can retry it.
      try {
        await prepare(hash)
        return true
      } catch { /* Retry on demand. */ }
    }
    return false
  }

  function warmNext (route: Route) {
    const next = nextCatalogue(route.href, home.href, home.parent!.href)
    if (!next) return
    const request = version
    const active = () => version === request && route === current && !showingSection && !document.hidden
    const schedule = (job: () => void) => requestAnimationFrame(() => {
      if (typeof requestIdleCallback === 'function') requestIdleCallback(job, { timeout: 350 })
      else setTimeout(job, 32)
    })
    const run = async () => {
      if (!active() || !await warm(next) || !active()) return
      const step = routes.resolve(next)?.prepareSlice
      if (!step) return
      // Prepare the map incrementally. Visiting it early completes the same
      // work synchronously, without waiting on the next idle callback.
      const slice = () => {
        if (!active()) return
        const stop = performance.now() + 3
        do {
          if (step()) return
        } while (performance.now() < stop)
        schedule(slice)
      }
      schedule(slice)
    }
    // On a first visit let the worker cache the initial reads. An explicit
    // gesture never waits for installation or idle time.
    const sw = import.meta.env.PROD && navigator.serviceWorker
    if (sw && !sw.controller) {
      const resume = () => {
        clearTimeout(timeout)
        sw.removeEventListener('controllerchange', resume)
        schedule(run)
      }
      const timeout = window.setTimeout(resume, 600)
      sw.addEventListener('controllerchange', resume)
    } else schedule(run)
  }

  function display (route: Route | null, animate: boolean, approach?: 'outward') {
    current = route
    const info = el('planetModal') as HTMLDialogElement
    if (info.open) info.close()
    navigation.update({ notice: '' })
    if (!route?.open) {
      const title = route?.name || 'Location unavailable'
      document.title = title + ' · Cosmos3D'
      navigation.update({ directory: title, hint: route
        ? 'Choose a destination to explore.'
        : 'This address does not match a known location. Open the explorer or go back to your previous view.' })
      renderTrail(el('directoryPath'), route || routes.root)
      renderDirectory(el('spaceDestinations'), route?.children || [home])
      if (!directory.open) directory.showModal()
      el('directoryTitle').focus()
      return
    }
    const returning = directory.open && route === lastView
    if (directory.open) directory.close()
    lastView = route
    const names = SpaceRoutes.trail(route)
      .filter(part => part === route || (part.open && !part.host && !part.group))
      .map(part => part.name).reverse()
    document.title = names.join(' · ') + ' | Cosmos3D'
    document.querySelector('meta[name="description"]')?.setAttribute('content', 'Explore ' + names.join(' in ') + ' in Cosmos3D. Browse nearby objects, sources and 3D views.')
    const trail = el('locationPath')
    navigation.update({ showPath: route !== home })
    renderTrail(trail, route)
    if (!returning) route.open(route, animate, approach)
  }

  async function visit (hash: string, animate: boolean, push: boolean, approach?: 'outward') {
    // Wheel momentum can hit the boundary many times during one download.
    // Preserve the original deadline and commit the transition only once.
    if (approach && pendingOut === hash) return
    pendingOut = undefined
    const request = ++version
    navigation.update({ message: '', retry: null })
    const section = sectionFor(hash)
    if (section) {
      if (!lastView) display(home, false)
      showingSection = true
      document.title = sections[section] + ' | Cosmos3D'
      return
    }
    const loading = prepare(hash)
    if (loading) {
      if (approach) pendingOut = hash
      const delay = window.setTimeout(() => {
        if (version === request) navigation.update({ message: 'Loading catalogue…' })
      }, 200)
      try {
        await loading
      } catch (error) {
        if (version !== request) return
        console.warn('Catalogue unavailable', error)
        navigation.update({ message: 'Catalogue unavailable · Retry', retry: () => visit(hash, animate, push, approach) })
        if (!lastView) display(home, false)
        return
      } finally {
        clearTimeout(delay)
        if (version === request) pendingOut = undefined
      }
      if (version !== request) return
      navigation.update({ message: '', retry: null })
    }
    const route = routes.resolve(hash)
    if (route && route.href !== location.hash) {
      if (push) history.pushState(null, '', route.href)
      else history.replaceState(null, '', route.href)
    }
    if (route !== current || push || showingSection) display(route, animate, approach)
    showingSection = false
    if (route?.open) warmNext(route)
  }
  const go = (route: Route, animate = true) => visit(route.href, animate, true)
  const restore = () => visit(!location.hash || location.hash === '#/' ? home.href : location.hash, false, false)

  function start () {
    window.addEventListener('hashchange', restore)
    window.addEventListener('popstate', restore)
    document.addEventListener('click', event => {
      const anchor = event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[href^="#/"]')
      if (!anchor || sectionFor(anchor.hash) || event.defaultPrevented || event.button !== 0 ||
          event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      if (anchor.hash !== current?.href || navigation.read().message) visit(anchor.hash, true, true)
    })
    actions.closeDirectory = () => go(lastView || home, false)
    actions.copyLocation = async () => {
      const url = location.href
      try {
        await navigator.clipboard.writeText(url)
        navigation.update({ notice: 'Link copied' })
        clearTimeout(timer)
        timer = window.setTimeout(() => navigation.update({ notice: '' }), 1800)
      } catch {
        window.prompt('Copy this location', url)
      }
    }
    return restore()
  }

  // A link opens the complete overview. Optical zoom enters the parent
  // near the previous subject, even if the catalogue had to load first.
  const zoomOut = (route: Route) => visit(route.href, true, true, 'outward')
  return { go, zoomOut, start, warm }
}
