import type { FeatureCollection } from "geojson"
import { AMENITY_KINDS, type AmenityKind } from "@/lib/places"

const METERS_PER_MINUTE = 5000 / 60
// Straight-line distance understates a real walk; same factor the scorer uses
const DETOUR_FACTOR = 1.35

interface Poi {
  lon: number
  lat: number
  name: string
}

export interface NearestPoiProps {
  nearest_grocery_name?: string
  nearest_grocery_m?: number
  nearest_transit_name?: string
  nearest_transit_m?: number
}

const LOAD_ATTEMPTS = 3
const RETRY_DELAY_MS = 2000

let groceryPromise: Promise<Poi[]> | null = null
let stopPromise: Promise<Poi[]> | null = null
let amenityPromise: Promise<FeatureCollection> | null = null

/** GTFS stop names are upper case ("LAVAL / LAURIER") — soften for display. */
function titleCase(text: string): string {
  return text.toLowerCase().replace(/(^|[\s/\-(])(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase())
}

async function fetchCollection(url: string): Promise<FeatureCollection> {
  for (let attempt = 1; ; attempt++) {
    try {
      const resp = await fetch(url)
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
      return (await resp.json()) as FeatureCollection
    } catch (err) {
      if (attempt >= LOAD_ATTEMPTS) throw err
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * attempt))
    }
  }
}

function toPois(fc: FeatureCollection, nameOf: (props: Record<string, unknown>) => string): Poi[] {
  const pois: Poi[] = []
  for (const feature of fc.features) {
    if (feature.geometry?.type !== "Point") continue
    const [lon, lat] = feature.geometry.coordinates
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue
    pois.push({ lon, lat, name: nameOf(feature.properties ?? {}) })
  }
  return pois
}

async function loadPois(url: string, nameOf: (props: Record<string, unknown>) => string): Promise<Poi[]> {
  return toPois(await fetchCollection(url), nameOf)
}

/** Hospitals, pharmacies and libraries. Rejects when the download fails, and tries again next time. */
export function loadAmenities(): Promise<FeatureCollection> {
  amenityPromise ??= fetchCollection("/data/amenities.geojson").catch((err) => {
    amenityPromise = null
    throw err
  })
  return amenityPromise
}

function amenityPois(fc: FeatureCollection, kind: AmenityKind): Poi[] {
  const features = fc.features.filter((f) => f.properties?.kind === kind)
  return toPois({ ...fc, features }, (p) => String(p.name))
}

function loadGroceries(): Promise<Poi[]> {
  groceryPromise ??= loadPois("/data/groceries-points.geojson", (p) =>
    String(p.name || p.brand || "Grocery store").trim(),
  ).catch(() => {
    groceryPromise = null // load again next time
    return []
  })
  return groceryPromise
}

function loadStops(): Promise<Poi[]> {
  stopPromise ??= loadPois("/data/stops.geojson", (p) =>
    titleCase(String(p.stop_name || "Transit stop").trim()),
  ).catch(() => {
    stopPromise = null
    return []
  })
  return stopPromise
}

function haversineMeters(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const r = 6_371_000
  const p = Math.PI / 180
  const dlat = (lat2 - lat1) * p
  const dlon = (lon2 - lon1) * p
  const a =
    Math.sin(dlat / 2) ** 2 +
    Math.cos(lat1 * p) * Math.cos(lat2 * p) * Math.sin(dlon / 2) ** 2
  return 2 * r * Math.asin(Math.sqrt(a))
}

function nearest(lon: number, lat: number, pois: Poi[]): { name: string; meters: number } | null {
  let best: Poi | null = null
  let bestDist = Infinity
  for (const poi of pois) {
    const d = haversineMeters(lon, lat, poi.lon, poi.lat)
    if (d < bestDist) {
      bestDist = d
      best = poi
    }
  }
  return best ? { name: best.name, meters: Math.round(bestDist) } : null
}

/** Tag each point feature with its nearest grocery store and transit stop, plus other places when given. */
export async function annotateNearestPois(
  fc: FeatureCollection,
  amenities: FeatureCollection | null = null,
): Promise<FeatureCollection> {
  const [groceries, stops] = await Promise.all([loadGroceries(), loadStops()])
  const others = amenities
    ? AMENITY_KINDS.map((kind) => ({ kind, pois: amenityPois(amenities, kind) }))
    : []

  const features = fc.features.map((feature) => {
    if (feature.geometry?.type !== "Point") return feature
    const [lon, lat] = feature.geometry.coordinates
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return feature

    const extra: NearestPoiProps & Record<string, unknown> = {}
    const grocery = nearest(lon, lat, groceries)
    if (grocery) {
      extra.nearest_grocery_name = grocery.name
      extra.nearest_grocery_m = grocery.meters
    }
    const stop = nearest(lon, lat, stops)
    if (stop) {
      extra.nearest_transit_name = stop.name
      extra.nearest_transit_m = stop.meters
    }
    for (const { kind, pois } of others) {
      const place = nearest(lon, lat, pois)
      if (place) {
        extra[`nearest_${kind}_name`] = place.name
        extra[`nearest_${kind}_m`] = place.meters
      }
    }
    return { ...feature, properties: { ...feature.properties, ...extra } }
  })

  return { ...fc, features }
}

/**
 * Estimated walk in minutes from a straight-line distance. The walk-zone flag
 * comes from real pedestrian routing, so the estimate is clamped to agree with
 * it: inside the zone never reads above the budget, outside never at or below.
 */
export function estimateWalkMinutes(meters: number, inZone: boolean, budgetMinutes: number): number {
  const estimate = Math.max(1, Math.round((meters * DETOUR_FACTOR) / METERS_PER_MINUTE))
  return inZone ? Math.min(estimate, budgetMinutes) : Math.max(estimate, budgetMinutes + 1)
}
