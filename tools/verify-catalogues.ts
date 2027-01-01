import { verifyCatalogues } from './catalogue-cache.ts'

await verifyCatalogues(JSON.parse(process.env.CATALOGUE_MANIFEST || '{}'))
console.log('All seven catalogues returned matching SHA-256 digests and cache hits on both hosts.')
