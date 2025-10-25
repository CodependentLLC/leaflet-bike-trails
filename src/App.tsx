// src/App.tsx
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { MapContainer, TileLayer, GeoJSON, useMap } from 'react-leaflet'
import L, { LatLngExpression, Map as LeafletMap } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { fetchOverpass, type PoiFilters } from './overpass'

const states = [
  'Alabama','Alaska','Arizona','Arkansas','California','Colorado','Connecticut','Delaware','District of Columbia','Florida',
  'Georgia','Hawaii','Idaho','Illinois','Indiana','Iowa','Kansas','Kentucky','Louisiana','Maine','Maryland','Massachusetts',
  'Michigan','Minnesota','Mississippi','Missouri','Montana','Nebraska','Nevada','New Hampshire','New Jersey','New Mexico',
  'New York','North Carolina','North Dakota','Ohio','Oklahoma','Oregon','Pennsylvania','Rhode Island','South Carolina',
  'South Dakota','Tennessee','Texas','Utah','Vermont','Virginia','Washington','West Virginia','Wisconsin','Wyoming'
]

const DEFAULT_CENTER: LatLngExpression = [39.8283, -98.5795]
const POI_MIN_ZOOM = 9
const DEBOUNCE_MS = 250

function useAbortController() {
  const ref = useRef<AbortController | null>(null)
  useEffect(() => () => { ref.current?.abort() }, [])
  return () => {
    ref.current?.abort()
    ref.current = new AbortController()
    return ref.current
  }
}

function FlyTo({ center }: { center: LatLngExpression | null }) {
  const map = useMap()
  useEffect(() => { if (center) map.flyTo(center, Math.max(map.getZoom(), 6), { duration: 0.8 }) }, [center, map])
  return null
}

const cache = new Map<string, any>()

// Emoji icons
const icon = (emoji: string) => L.divIcon({ className: 'pill', html: emoji })
const icons = {
  restaurant: icon('🍽️'), cafe: icon('☕'), fast_food: icon('🍽️'), biergarten: icon('🍽️'),
  drinking_water: icon('🚰'), toilets: icon('🚻'), shelter: icon('🏕️'), bench: icon('🪑'),
  camp_site: icon('🏕️'), picnic_site: icon('🏕️'), fallback: icon('📍'),
}
function pickIcon(props: Record<string,string>) {
  const a = props['amenity']; const t = props['tourism']
  return (icons as any)[a] || (icons as any)[t] || icons.fallback
}

export default function App() {
  const [stateName, setStateName] = useState<string>('') // choose state first
  const [loading, setLoading] = useState(false)
  const [status, setStatus] = useState<string>('Select a state, choose categories, then Load.')
  const [trails, setTrails] = useState<GeoJSON.FeatureCollection | null>(null)
  const [pois, setPois] = useState<GeoJSON.FeatureCollection | null>(null)
  const [center, setCenter] = useState<LatLngExpression | null>(null)
  const [zoom, setZoom] = useState<number>(4)
  const mapRef = useRef<LeafletMap | null>(null)
  const makeAborter = useAbortController()
  const debounceRef = useRef<number | null>(null)

  // Category toggles
  const [wantFood, setWantFood] = useState(true)          // restaurant, fast_food, biergarten, cafe
  const [wantWater, setWantWater] = useState(true)        // drinking_water
  const [wantRestroom, setWantRestroom] = useState(true)  // toilets
  const [wantLodging, setWantLodging] = useState(false)   // shelter (amenity) + camp_site/picnic_site (tourism)
  const [wantBenches, setWantBenches] = useState(false)   // bench

  const trailStyle = useMemo(() => ({ color: '#2c7fb8', weight: 3, opacity: 0.8 }), [])

  function buildFilters(): PoiFilters {
    const amenity: string[] = []
    const tourism: string[] = []
    if (wantFood) amenity.push('restaurant','fast_food','biergarten','cafe')
    if (wantWater) amenity.push('drinking_water')
    if (wantRestroom) amenity.push('toilets')
    if (wantLodging) { amenity.push('shelter'); tourism.push('camp_site','picnic_site') }
    if (wantBenches) amenity.push('bench')
    return { amenity, tourism }
  }

  async function loadData(selected: string) {
    const aborter = makeAborter()
    const filters = buildFilters()
    const keyTrails = `${selected}:trails`
    const keyPois = `${selected}:pois:${filters.amenity.sort().join(',')}:${filters.tourism.sort().join(',')}`

    setLoading(true)
    setStatus('Loading from OpenStreetMap…')
    try {
      const [trailsJson, poisJson] = await Promise.all([
        cache.get(keyTrails) ?? fetchOverpass(selected, 'trails', aborter.signal),
        // Only query POIs if at least one category is selected
        (filters.amenity.length || filters.tourism.length)
          ? (cache.get(keyPois) ?? fetchOverpass(selected, 'pois', aborter.signal, filters))
          : Promise.resolve({ type: 'FeatureCollection', features: [] }),
      ])
      cache.set(keyTrails, trailsJson)
      cache.set(keyPois, poisJson)

      const toGeo = (await import('osmtogeojson')).default
      const trailsGj = toGeo(trailsJson)
      const poisGj = toGeo(poisJson)
      setTrails(trailsGj)
      setPois(poisGj)

      // Center based on POIs if available, else default
      const coords: [number, number][] = []
      for (const f of (poisGj.features as any)) {
        if (f.geometry?.type === 'Point') coords.push([f.geometry.coordinates[1], f.geometry.coordinates[0]])
      }
      if (coords.length) {
        const lat = coords.reduce((a,b)=>a+b[0],0)/coords.length
        const lng = coords.reduce((a,b)=>a+b[1],0)/coords.length
        setCenter([lat, lng])
      } else {
        setCenter(DEFAULT_CENTER)
      }
      setStatus(`Loaded ${trailsGj.features.length} trail features and ${poisGj.features.length} POIs.`)
    } catch (e: any) {
      console.error(e)
      setStatus(e?.message?.includes('429') ? 'Rate limited (429). Try fewer categories or wait a bit.' : `Failed: ${e.message}`)
    } finally {
      setLoading(false)
    }
  }

  // POIs as a single GeoJSON layer; only render when zoomed in
  function PoiLayer() {
    if (!pois || zoom < POI_MIN_ZOOM) return null
    const onlyPoints = {
      type: 'FeatureCollection',
      features: (pois.features as any[]).filter(f => f.geometry?.type === 'Point')
    } as any
    return (
      <GeoJSON
        data={onlyPoints}
        pointToLayer={(feature: any, latlng) => L.marker(latlng, { icon: pickIcon(feature.properties || {}) })}
        onEachFeature={(feature: any, layer) => {
          const p = feature.properties || {}
          const name = p.name || 'Unnamed'
          const cat = p.amenity || p.tourism || 'poi'
          const html =
            `<strong>${name}</strong><div>${cat}</div>` +
            (p.operator ? `<div>Operator: ${p.operator}</div>` : '') +
            (p.website ? `<div><a href="${p.website}" target="_blank" rel="noreferrer">Website</a></div>` : '')
          layer.bindPopup(html)
        }}
      />
    )
  }

  function LegendControl() {
    const map = useMap()
    useEffect(() => {
      const div = L.DomUtil.create('div', 'legend')
      div.style.background = 'white'
      div.style.padding = '8px 10px'
      div.style.borderRadius = '8px'
      div.style.boxShadow = '0 1px 4px rgba(0,0,0,.15)'
      div.innerHTML = `
        <h4 style="margin:0 0 6px 0;font-size:14px">Legend</h4>
        <div><span class="pill">🚲</span> Trails (blue)</div>
        <div><span class="pill">🍽️</span> Food</div>
        <div><span class="pill">☕</span> Cafe</div>
        <div><span class="pill">🚰</span> Water</div>
        <div><span class="pill">🚻</span> Restrooms</div>
        <div><span class="pill">🏕️</span> Shelter/Camping</div>
        <div><span class="pill">🪑</span> Bench</div>
      `
      const ctrl = L.control({ position: 'bottomleft' })
      // @ts-ignore
      ctrl.onAdd = () => div
      ctrl.addTo(map)
      return () => ctrl.remove()
    }, [map])
    return null
  }

  return (
    <div style={{height:'100%'}}>
      <div className="topbar">
        <div className="control-row" style={{rowGap: 8}}>
          <label htmlFor="state">State:</label>
          <select
            id="state"
            className="select"
            value={stateName}
            onChange={(e)=>{
              const next = e.target.value
              setStateName(next)
              // optional debounce if you auto-load on state change later
              if (debounceRef.current) window.clearTimeout(debounceRef.current)
            }}
          >
            <option value="" disabled>Select a state…</option>
            {states.map(s=> <option key={s} value={s}>{s}</option>)}
          </select>

          {/* Category toggles */}
          <label className="checkbox"><input type="checkbox" checked={wantFood} onChange={e=>setWantFood(e.target.checked)} /> Food/Drink</label>
          <label className="checkbox"><input type="checkbox" checked={wantWater} onChange={e=>setWantWater(e.target.checked)} /> Water</label>
          <label className="checkbox"><input type="checkbox" checked={wantRestroom} onChange={e=>setWantRestroom(e.target.checked)} /> Restrooms</label>
          <label className="checkbox"><input type="checkbox" checked={wantLodging} onChange={e=>setWantLodging(e.target.checked)} /> Lodging/Camping</label>
          <label className="checkbox"><input type="checkbox" checked={wantBenches} onChange={e=>setWantBenches(e.target.checked)} /> Benches</label>

          <button
            className="btn"
            onClick={()=> stateName && loadData(stateName)}
            disabled={!stateName || loading}
            title={!stateName ? 'Pick a state first' : undefined}
          >
            {loading ? 'Loading…' : 'Load'}
          </button>
        </div>
        <div className="status">
          {status} {zoom < POI_MIN_ZOOM ? <span className="pill" style={{marginLeft:8}}>Zoom in to see POIs</span> : null}
        </div>
      </div>

      <MapContainer
        preferCanvas
        className="map"
        center={DEFAULT_CENTER}
        zoom={4}
        scrollWheelZoom
        whenCreated={(m)=>{ mapRef.current = m; setZoom(m.getZoom()); m.on('zoomend', ()=>setZoom(m.getZoom())) }}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        {trails && (
          <GeoJSON
            data={trails as any}
            style={trailStyle as any}
            onEachFeature={(feature, layer) => {
              const p: any = feature.properties || {}
              const name = p.name || p.ref || 'Bicycle route / trail'
              layer.bindPopup(`<strong>${name}</strong>`)
            }}
          />
        )}
        <PoiLayer />
        <LegendControl />
        <FlyTo center={center} />
      </MapContainer>
    </div>
  )
}
