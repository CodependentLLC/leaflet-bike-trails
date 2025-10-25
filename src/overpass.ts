// src/overpass.ts
export type OverpassKind = 'trails' | 'pois'

export type PoiFilters = {
  amenity: string[]
  tourism: string[]
}

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://z.overpass-api.de/api/interpreter',
]

// Build Overpass QL, limited to an admin_level=4 area (state)
export function buildQL(stateName: string, kind: OverpassKind, filters?: PoiFilters) {
  const header = '[out:json][timeout:120];\n'
  const area =
    `area["boundary"="administrative"]["admin_level"="4"]["name"="${stateName}"]->.searchArea;\n`

  if (kind === 'trails') {
    // Leaner trail query to reduce payloads & 429s
    const body =
      '(\n' +
      '  way["highway"="cycleway"](area.searchArea);\n' +
      '  relation["route"="bicycle"](area.searchArea);\n' +
      ');\n' +
      'out geom;'
    return header + area + body
  }

  // POIs based on user-selected categories
  const amen = filters?.amenity ?? []
  const tour = filters?.tourism ?? []

  // If nothing selected, return a tiny no-op (caller normally avoids calling)
  if (amen.length === 0 && tour.length === 0) {
    return header + area + 'node(0,0,0,0); out;'
  }

  const parts: string[] = ['(\n']
  if (amen.length) parts.push(`  node["amenity"~"${amen.join('|')}"](area.searchArea);\n`)
  if (tour.length) parts.push(`  node["tourism"~"${tour.join('|')}"](area.searchArea);\n`)
  parts.push(');\n' + 'out center;')

  return header + area + parts.join('')
}

async function postOverpass(url: string, ql: string, signal?: AbortSignal) {
  const form = new URLSearchParams({ data: ql })
  const res = await fetch(url, {
    method: 'POST',
    body: form,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
    signal,
  })
  return res
}

// Simple retry with small backoff and endpoint rotation
export async function fetchOverpass(
  stateName: string,
  kind: OverpassKind,
  signal?: AbortSignal,
  filters?: PoiFilters
) {
  const ql = buildQL(stateName, kind, filters)
  const maxAttempts = 3

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const endpoint = ENDPOINTS[attempt % ENDPOINTS.length]
    const res = await postOverpass(endpoint, ql, signal)
    if (res.ok) return res.json()

    // If 429 or 5xx, small backoff and try next endpoint
    if (res.status === 429 || (res.status >= 500 && res.status < 600)) {
      const wait = 400 * (attempt + 1)
      await new Promise(r => setTimeout(r, wait))
      continue
    }
    // Other errors: throw immediately
    throw new Error(`Overpass error ${res.status}`)
  }

  throw new Error('Overpass unavailable after retries')
}
