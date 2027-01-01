export interface Connection {
  saveData?: boolean
  effectiveType?: string
}

// Only warm the next scale. Planet and moon views, Finder and the text
// catalogue should not pay for the intergalactic survey on first load.
export function nextCatalogue (route: string, home: string, galaxy: string) {
  if (route === home) return galaxy
  if (route === '#/virgo-supercluster') return '#/nearby-superclusters'
  if (route === '#/nearby-superclusters') return '#/cosmic-web'
}

export function canWarm (connection: Connection | undefined) {
  return !connection?.saveData && !['slow-2g', '2g'].includes(connection?.effectiveType ?? '')
}
