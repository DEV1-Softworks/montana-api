// Fails when the first load gets too heavy for a slow mobile connection.
//
// Measures the gzip size of everything index.html loads up front (the
// entry script, its preloaded chunks and stylesheets). Lazy-loaded screens
// are not counted: they download later and are cached by the service worker.
//
// Usage: node scripts/check-size.mjs [budget-in-kb]

import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

const BUDGET_KB = Number(process.argv[2] ?? 100)
const DIST = resolve(import.meta.dirname, '../../public/app')
const BASE = '/app/'

const html = readFileSync(join(DIST, 'index.html'), 'utf8')
const assets = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)]
  .map((match) => match[1])
  .filter((url) => url.startsWith(BASE))

if (assets.length === 0) {
  console.error('No scripts or stylesheets found in index.html. Did the build run?')
  process.exit(1)
}

let total = 0

for (const url of new Set(assets)) {
  const bytes = gzipSync(readFileSync(join(DIST, url.slice(BASE.length)))).length
  total += bytes
  console.log(`${(bytes / 1024).toFixed(1).padStart(7)} KB  ${url}`)
}

const totalKb = total / 1024
console.log(`${totalKb.toFixed(1).padStart(7)} KB  total (gzip), budget ${BUDGET_KB} KB`)

if (totalKb > BUDGET_KB) {
  console.error(`Initial load is over budget by ${(totalKb - BUDGET_KB).toFixed(1)} KB.`)
  process.exit(1)
}
