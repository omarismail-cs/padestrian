"use client"

import { useRef, useCallback, useState, useEffect, useMemo } from "react"
import Map, { NavigationControl, GeolocateControl, Popup, Source, Layer, type MapRef } from "react-map-gl/mapbox"
import type { MapMouseEvent } from "react-map-gl/mapbox"
import type { GeoJSON, Feature, Point } from "geojson"
import "mapbox-gl/dist/mapbox-gl.css"
import { AmenityPopupCard, GroceryPopupCard } from "@/components/map/grocery-popup"
import { ListingPopupCard } from "@/components/map/listing-popup"
import {
  mergeListingsWithPersonal,
  isCustomListing,
} from "@/lib/custom-listing"
import {
  buildListingMapFilter,
  isListingFeature,
  passesListingFilters,
} from "@/lib/listing-filters"
import {
  AMENITY_KINDS,
  applyNeeds,
  isDefaultNeeds,
  neededKinds,
  type Needs,
  type PlaceKind,
} from "@/lib/places"
import type { Basemap } from "@/lib/basemap"
import { annotateNearestPois, loadAmenities } from "@/lib/nearest-poi"
import {
  fetchWalkZoneLayers,
  rescoreFeatureCollection,
  type WalkMinutes,
} from "@/lib/score-point"

const CENTER = { longitude: -75.6972, latitude: 45.4215 }
const ZOOM   = 12.5

// Mapbox Standard: light/dark and the basemap look are config on one loaded
// style, so switching is instant with no reload
const MAP_STYLE = "mapbox://styles/mapbox/standard"

const BASEMAP_CONFIG: Record<Basemap, Record<string, string | boolean>> = {
  standard: { theme: "monochrome", show3dObjects: false },
  vivid: { theme: "default", show3dObjects: false },
}

function basemapConfig(basemap: Basemap, theme: "light" | "dark") {
  return { ...BASEMAP_CONFIG[basemap], lightPreset: theme === "dark" ? "night" : "day" }
}

// Map layer colours — distinct from listing house icons
const LAYER_TRANSIT_COLOR = "#0ea5e9"  // sky   — transit stop pins
const LAYER_SMOKE_TRANSIT = "#8b5cf6"  // violet — transit walk zone fill
const LAYER_SMOKE_GROCERY = "#84cc16"  // lime   — grocery walk zone fill

/** Below this zoom, stops are too dense for badges */
const STOP_BADGE_ZOOM = 14.5

// Pre-tinted house PNGs (homes are house shapes; stores and stops are round badges)
const HOUSE_ICONS = [
  { id: "house-walkable", url: "/images/home-walkable.png" },
  { id: "house-grocery", url: "/images/home-grocery.png" },
  { id: "house-transit", url: "/images/home-transit.png" },
  { id: "house-neither", url: "/images/home-neither.png" },
  { id: "house-default", url: "/images/home-default.png" },
] as const

interface Filters {
  walkableOnly: boolean
  walkMinutes: WalkMinutes
  maxRent: number
  beds: string[]
  baths: string[]
}

interface LayerVisibility {
  places: Record<PlaceKind, boolean>
  smoke: boolean
  kijijiListings: boolean
}

interface PopupInfo {
  longitude: number
  latitude: number
  properties: Record<string, unknown>
  layerId: string
  zoom: number
}

export interface MapFocusListing {
  lon: number
  lat: number
  properties: Record<string, unknown>
}

interface MapViewProps {
  filters: Filters
  layers: LayerVisibility
  needs: Needs
  onStatsUpdate: (total: number, walkable: number) => void
  theme: "light" | "dark"
  basemap: Basemap
  customListing: Feature<Point> | null
  savedKijijiImports: Feature<Point>[]
  flyToCustomKey: number
  onListingsChange?: (fc: GeoJSON.FeatureCollection) => void
  focusListing: MapFocusListing | null
  focusListingKey: number
  onLocateMe?: (lon: number, lat: number) => void
  /** Bumped by Retry so everything that needs walk data loads it again */
  scoreAttempt: number
  onRetryScoring: () => void
}

/** Same as grocery POI popups — scalar offset works with Mapbox anchor-bottom */
const POI_POPUP_OFFSET = 12

/** Zoom → house icon scale */
const HOUSE_SIZE_STOPS = [10, 0.6, 14, 0.9, 18, 1.2] as const
const HOUSE_ICON_PX = 28
const FOCUS_ZOOM = 15

/** Puts the card on the roof. It has to touch the house, or moving the mouse to the card closes it. */
function listingPopupOffset(zoom: number): number {
  const [z0, s0, , , z1, s1] = HOUSE_SIZE_STOPS // evenly spaced, so one line is enough
  const t = Math.min(1, Math.max(0, (zoom - z0) / (z1 - z0)))
  return HOUSE_ICON_PX * (s0 + t * (s1 - s0)) - 3
}

export function MapView({
  filters,
  layers,
  needs,
  onStatsUpdate,
  theme,
  basemap,
  customListing,
  savedKijijiImports,
  flyToCustomKey,
  onListingsChange,
  focusListing,
  focusListingKey,
  onLocateMe,
  scoreAttempt,
  onRetryScoring,
}: MapViewProps) {
  const mapRef = useRef<MapRef>(null)
  const mapInteractingRef = useRef(false)
  const [popupInfo, setPopupInfo]   = useState<PopupInfo | null>(null)
  const [cursor,    setCursor]      = useState<string>("auto")
  const popupHoverRef = useRef(false)

  const [baseListings, setBaseListings] = useState<GeoJSON.FeatureCollection | null>(null)
  const [scoredListings, setScoredListings] = useState<GeoJSON.FeatureCollection | null>(null)
  const [listings, setListings] = useState<GeoJSON.FeatureCollection | null>(null)
  const [groceries, setGroceries] = useState<GeoJSON.FeatureCollection | null>(null)
  const [stops,     setStops]     = useState<GeoJSON.FeatureCollection | null>(null)
  const [amenities, setAmenities] = useState<GeoJSON.FeatureCollection | null>(null)
  const [smokeData, setSmokeData] = useState<GeoJSON.FeatureCollection | null>(null)
  const [hasScores, setHasScores] = useState(false)
  const [scoreError, setScoreError] = useState(false)
  const [amenityError, setAmenityError] = useState(false)
  const [groceryIconReady, setGroceryIconReady] = useState(false)
  const [transitIconReady, setTransitIconReady] = useState(false)
  const [amenityIconsReady, setAmenityIconsReady] = useState(false)
  const [houseIconReady, setHouseIconReady] = useState(false)

  const loadMapIcons = useCallback(() => {
    const map = mapRef.current?.getMap()
    if (!map) return

    const loadIcon = (
      id: string,
      url: string,
      onReady: (loaded: boolean) => void,
      pixelRatio = 2,
    ) => {
      if (map.hasImage(id)) {
        onReady(true)
        return
      }
      map.loadImage(url, (err, image) => {
        if (err || !image) {
          console.warn(`${id} failed to load`, err)
        } else if (!map.hasImage(id)) {
          map.addImage(id, image, { pixelRatio })
        }
        onReady(!err && Boolean(image))
      })
    }

    loadIcon("grocery-badge", "/images/grocery-badge.png", setGroceryIconReady, 4)
    loadIcon("transit-badge", "/images/transit-badge.png", setTransitIconReady, 4)

    let amenityLoaded = 0
    for (const kind of AMENITY_KINDS) {
      loadIcon(`${kind}-badge`, `/images/${kind}-badge.png`, () => {
        amenityLoaded += 1
        if (amenityLoaded >= AMENITY_KINDS.length) setAmenityIconsReady(true)
      }, 4)
    }

    let houseLoaded = 0
    const onHouseIconReady = () => {
      houseLoaded += 1
      if (houseLoaded >= HOUSE_ICONS.length) setHouseIconReady(true)
    }
    for (const { id, url } of HOUSE_ICONS) {
      loadIcon(id, url, onHouseIconReady, 4)
    }
  }, [])

  // A style (re)load wipes custom images; reload icons then let Sources mount
  useEffect(() => {
    const map = mapRef.current?.getMap()
    if (!map) return

    const syncIcons = () => {
      setGroceryIconReady(false)
      setTransitIconReady(false)
      setAmenityIconsReady(false)
      setHouseIconReady(false)
      loadMapIcons()
    }

    map.on("style.load", syncIcons)
    // Catch style.load if it finished before this effect ran
    map.once("idle", () => {
      if (!map.hasImage("grocery-badge")) syncIcons()
    })

    return () => {
      map.off("style.load", syncIcons)
    }
  }, [loadMapIcons])

  // Apply light/dark preset and basemap look to the loaded style
  useEffect(() => {
    const map = mapRef.current?.getMap()
    if (!map) return
    const apply = () => {
      try {
        for (const [name, value] of Object.entries(basemapConfig(basemap, theme))) {
          map.setConfigProperty("basemap", name, value)
        }
      } catch {
        // Style not ready yet; the style.load listener below retries
      }
    }
    apply()
    map.on("style.load", apply)
    return () => {
      map.off("style.load", apply)
    }
  }, [basemap, theme])

  // Load core data on mount
  useEffect(() => {
    // Listings: live Supabase API, fall back to static GeoJSON
    fetch("/api/listings")
      .then(r => r.ok ? r.json() : Promise.reject())
      .catch(() => fetch("/data/listings-scored.geojson").then(r => r.ok ? r.json() : Promise.reject()))
      .catch(() => fetch("/data/listings.geojson").then(r => r.json()))
      .then((d: GeoJSON.FeatureCollection) => {
        setBaseListings(d)
        const props = d.features[0]?.properties
        setHasScores(
          d.features.length > 0 &&
          props != null &&
          ("near_grocery" in props || "near_transit" in props),
        )
      })
      .catch(() => console.warn("No listings data found"))

    fetch("/data/groceries-points.geojson")
      .then(r => r.json())
      .then(setGroceries)
      .catch(() => console.warn("No groceries data found"))
  }, [])

  useEffect(() => {
    if (!layers.smoke) return
    let cancelled = false
    fetchWalkZoneLayers(filters.walkMinutes)
      .then((data) => {
        if (!cancelled) setSmokeData(data)
      })
      .catch(() => console.warn("Walk zones failed to load"))
    return () => {
      cancelled = true
    }
  }, [layers.smoke, filters.walkMinutes, scoreAttempt])

  // Lazy-load transit stops when that layer is turned on
  useEffect(() => {
    if (layers.places.transit && !stops) {
      fetch("/data/stops.geojson")
        .then(r => r.json())
        .then(setStops)
        .catch(() => console.warn("No stops data found"))
    }
  }, [layers.places.transit, stops])

  const visibleAmenities = AMENITY_KINDS.filter((kind) => layers.places[kind])
  const showAmenities = visibleAmenities.length > 0
  const visibleAmenityKey = visibleAmenities.join()

  useEffect(() => {
    if (!visibleAmenityKey || amenities) return
    let cancelled = false
    loadAmenities()
      .then((data) => {
        if (!cancelled) setAmenities(data)
      })
      .catch(() => console.warn("Amenities failed to load"))
    return () => {
      cancelled = true
    }
  }, [visibleAmenityKey, amenities, scoreAttempt])

  useEffect(() => {
    if (!baseListings) return
    // The API already serves 10-minute scores
    if (filters.walkMinutes === 10) {
      setScoredListings(baseListings)
      setScoreError(false)
      return
    }
    let cancelled = false
    rescoreFeatureCollection(baseListings, filters.walkMinutes)
      .then((fc) => {
        if (cancelled) return
        setScoredListings(fc)
        setScoreError(false)
      })
      .catch(() => {
        if (cancelled) return
        // Leave the current pins in place and offer a retry
        setScoredListings((prev) => prev ?? baseListings)
        setScoreError(true)
      })
    return () => {
      cancelled = true
    }
  }, [baseListings, filters.walkMinutes, scoreAttempt])

  useEffect(() => {
    if (!scoredListings) return
    let cancelled = false
    const merged = mergeListingsWithPersonal(scoredListings, savedKijijiImports, customListing)
    const needsAmenities = AMENITY_KINDS.some((kind) => needs[kind])
    // Show pins right away; nearest store/stop details follow once that data loads
    if (!needsAmenities) {
      setListings(applyNeeds(merged, needs))
      setAmenityError(false)
    }
    void (async () => {
      const amenityData = needsAmenities ? await loadAmenities().catch(() => null) : null
      const annotated = await annotateNearestPois(merged, amenityData)
      if (cancelled) return
      setListings(applyNeeds(annotated, needs))
      setAmenityError(needsAmenities && !amenityData)
    })()
    const anyScores = merged.features.some((f) => {
      const p = f.properties
      return p != null && ("near_grocery" in p || "near_transit" in p)
    })
    if (anyScores) setHasScores(true)
    return () => {
      cancelled = true
    }
  }, [scoredListings, customListing, savedKijijiImports, needs, scoreAttempt])

  useEffect(() => {
    if (listings) onListingsChange?.(listings)
  }, [listings, onListingsChange])

  useEffect(() => {
    if (!focusListing || focusListingKey === 0) return
    const map = mapRef.current?.getMap()
    if (!map) return
    map.flyTo({
      center: [focusListing.lon, focusListing.lat],
      zoom: FOCUS_ZOOM,
      duration: 1200,
    })
    setPopupInfo({
      longitude: focusListing.lon,
      latitude: focusListing.lat,
      properties: focusListing.properties,
      layerId: "listings-symbol",
      zoom: FOCUS_ZOOM,
    })
  }, [focusListing, focusListingKey])

  useEffect(() => {
    if (!customListing || flyToCustomKey === 0) return
    const coords = customListing.geometry?.coordinates
    if (!coords || coords.length < 2) return
    const map = mapRef.current?.getMap()
    if (!map) return
    map.flyTo({
      center: [coords[0], coords[1]],
      zoom: FOCUS_ZOOM,
      duration: 1200,
    })
    const p = customListing.properties ?? {}
    setPopupInfo({
      longitude: coords[0],
      latitude: coords[1],
      properties: p,
      layerId: "listings-symbol",
      zoom: FOCUS_ZOOM,
    })
  }, [customListing, flyToCustomKey])

  const listingFilterExpr = useMemo(
    () =>
      buildListingMapFilter(filters, {
        kijijiListings: layers.kijijiListings,
      }) as mapboxgl.FilterSpecification,
    [filters, layers.kijijiListings],
  )

  const listingIconExpr = useMemo((): mapboxgl.DataDrivenPropertyValueSpecification<string> => {
    if (!hasScores) return "house-default"
    return [
      "match", ["get", "walk_match"],
      "walkable", "house-walkable",
      ["grocery", "some"], "house-grocery",
      "transit", "house-transit",
      "house-neither",
    ]
  }, [hasScores])

  const handleMoveStart = useCallback(() => {
    mapInteractingRef.current = true
    setPopupInfo(null)
    setCursor("auto")
  }, [])

  const handleMoveEnd = useCallback(() => {
    mapInteractingRef.current = false
  }, [])

  // Recompute stats from raw data (not rendered features) so they're always accurate
  useEffect(() => {
    if (!listings) return
    const layerState = {
      kijijiListings: layers.kijijiListings,
    }
    const features = listings.features.filter((f) => {
      const p = f.properties ?? {}
      if (isCustomListing(p.source)) return false
      return passesListingFilters(p, filters, layerState)
    })
    const total = features.length
    const walkable = features.filter(f => f.properties?.eligible).length
    onStatsUpdate(total, walkable)
  }, [filters, listings, layers.kijijiListings, onStatsUpdate])

  const isListingPopup = useCallback((info: PopupInfo | null) => {
    if (!info) return false
    return isListingFeature(info.properties)
  }, [])

  const tryDismissPopup = useCallback(() => {
    if (popupHoverRef.current) return
    setPopupInfo(null)
    setCursor("auto")
  }, [])

  const handleListingPopupMouseEnter = useCallback(() => {
    popupHoverRef.current = true
  }, [])

  const handleListingPopupMouseLeave = useCallback(() => {
    popupHoverRef.current = false
    setPopupInfo(null)
    setCursor("auto")
  }, [])

  const handleMouseMove = useCallback((event: MapMouseEvent) => {
    if (mapInteractingRef.current) return

    const feature =
      event.features?.find((f) => f.layer?.id === "listings-symbol") ??
      event.features?.find((f) => f.layer?.id === "groceries-symbol") ??
      event.features?.find((f) =>
        f.layer?.id === "listings-symbol" ||
        isListingFeature(f.properties ?? {}),
      ) ??
      event.features?.[0]
    if (!feature) {
      setCursor("auto")
      tryDismissPopup()
      return
    }

    popupHoverRef.current = false

    let longitude = event.lngLat.lng
    let latitude = event.lngLat.lat
    const geom = feature.geometry
    if (geom?.type === "Point" && Array.isArray(geom.coordinates)) {
      const [lng, lat] = geom.coordinates
      if (Number.isFinite(lng) && Number.isFinite(lat)) {
        longitude = lng
        latitude = lat
      }
    }
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) {
      setPopupInfo(null)
      return
    }

    setCursor("pointer")
    setPopupInfo({
      longitude,
      latitude,
      properties: feature.properties || {},
      layerId: feature.layer?.id || "",
      zoom: event.target.getZoom(),
    })
  }, [tryDismissPopup])

  const handleMouseLeave = useCallback(() => {
    // Next tick so pointer can enter the popup DOM without closing first
    setTimeout(() => tryDismissPopup(), 0)
  }, [tryDismissPopup])

  const formatPopup = (info: PopupInfo) => {
    const p = info.properties

    if (isListingFeature(p)) {
      // The popup may have opened before scores or walk times were ready
      const current = listings?.features.find((f) => String(f.properties?.id) === String(p.id))
      const properties: Record<string, unknown> = { ...p, ...current?.properties }
      // Until the chosen places are checked, the stored score only answers the default question
      const isChecked = isDefaultNeeds(needs) || properties.walk_match != null
      return (
        <ListingPopupCard
          properties={properties}
          showBadge={isChecked && (hasScores || isCustomListing(p.source))}
          needs={needs}
        />
      )
    }

    if (info.layerId.includes("smoke") || p.role === "transit_zone" || p.role === "grocery_zone") {
      const mins = p.walk_minutes != null ? `${p.walk_minutes} min walk` : "Walk zone"
      return (
        <div>
          <p className="font-semibold text-foreground">{String(p.label || p.role || "Zone")}</p>
          <p className="text-muted-foreground text-xs">{mins}</p>
        </div>
      )
    }

    if (p.role === "center" || p.label) {
      return (
        <div>
          <p className="font-semibold text-foreground">{String(p.label || "")}</p>
          {p.walk_minutes != null && (
            <p className="text-muted-foreground text-xs">{String(p.walk_minutes)} min walk</p>
          )}
        </div>
      )
    }

    if (p.stop_name) {
      return (
        <div>
          <p className="font-semibold text-foreground">{String(p.stop_name)}</p>
          {Boolean(p.stop_id) && <p className="text-muted-foreground text-xs">Stop {String(p.stop_id)}</p>}
        </div>
      )
    }

    if (info.layerId === "amenities-symbol") {
      return <AmenityPopupCard properties={p} />
    }

    if (p.name) {
      return <GroceryPopupCard properties={p} />
    }

    return <p className="text-foreground text-sm">No details</p>
  }

  const showGroceries = Boolean(groceries && layers.places.grocery && groceryIconReady)
  // Keep other places under the grocery badges, whichever layer was turned on first
  const placesBeforeId = showGroceries ? "groceries-symbol" : undefined

  const zoneRoles = neededKinds(needs).map((kind) => `${kind}_zone`)

  return (
    <Map
      ref={mapRef}
      mapboxAccessToken={process.env.NEXT_PUBLIC_MAPBOX_TOKEN}
      initialViewState={{ ...CENTER, zoom: ZOOM }}
      style={{ width: "100%", height: "100%" }}
      mapStyle={MAP_STYLE}
      // Constructor-only: start in the right preset (later changes go through setConfigProperty)
      config={{ basemap: basemapConfig(basemap, theme) }}
      styleDiffing={false}
      interactiveLayerIds={[
        "listings-symbol",
        "groceries-symbol",
        "amenities-symbol",
        "stops-circle",
        "stops-symbol",
        "smoke-centers",
        "smoke-zones-fill",
      ]}
      cursor={cursor}
      onLoad={loadMapIcons}
      onMoveStart={handleMoveStart}
      onMoveEnd={handleMoveEnd}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
    >
      {(scoreError || amenityError) && (
        <div
          role="alert"
          className="absolute bottom-6 left-1/2 z-10 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-border bg-card/95 px-4 py-2.5 text-sm text-foreground shadow-lg"
        >
          <span>
            {scoreError
              ? <>Couldn&apos;t load {filters.walkMinutes}-min walk data. Pins may be out of date.</>
              : <>Couldn&apos;t load pharmacies, libraries and hospitals, so walkable results are incomplete.</>}
          </span>
          <button
            type="button"
            className="shrink-0 cursor-pointer font-medium underline underline-offset-2"
            onClick={onRetryScoring}
          >
            Retry
          </button>
        </div>
      )}
      <NavigationControl position="bottom-right" />
      {onLocateMe && (
        <GeolocateControl
          position="bottom-right"
          trackUserLocation={false}
          showAccuracyCircle={false}
          onGeolocate={(e) => onLocateMe(e.coords.longitude, e.coords.latitude)}
        />
      )}

      {/* ── Listings (pre-colored house icons, same pattern as groceries) ── */}
      {listings && houseIconReady && (
        <Source id="listings" type="geojson" data={listings}>
          <Layer
            id="listings-symbol"
            type="symbol"
            filter={listingFilterExpr}
            layout={{
              "icon-image": listingIconExpr,
              "icon-anchor": "bottom",
              "icon-size": [
                "interpolate", ["linear"], ["zoom"],
                ...HOUSE_SIZE_STOPS,
              ],
              "icon-allow-overlap": true,
              "icon-ignore-placement": true,
            }}
          />
        </Source>
      )}

      {/* ── Groceries (custom store icon) ─────────────────────────── */}
      {groceries && showGroceries && (
        <Source id="groceries" type="geojson" data={groceries}>
          <Layer
            id="groceries-symbol"
            type="symbol"
            slot="top"
            layout={{
              "icon-image": "grocery-badge",
              "icon-size": [
                "interpolate", ["linear"], ["zoom"],
                10, 0.55,
                14, 0.85,
                18, 1.1,
              ],
              "icon-allow-overlap": true,
              "icon-ignore-placement": true,
            }}
          />
        </Source>
      )}

      {/* ── Transit stops — dots, then badges once there is room for them ── */}
      {stops && layers.places.transit && (
        <Source id="stops" type="geojson" data={stops}>
          <Layer
            id="stops-circle"
            type="circle"
            slot="top"
            beforeId={placesBeforeId}
            minzoom={11}
            maxzoom={transitIconReady ? STOP_BADGE_ZOOM : 24}
            paint={{
              "circle-radius": [
                "interpolate", ["linear"], ["zoom"],
                11, 2.2,
                13, 2.8,
                16, 3.4,
              ],
              "circle-color": LAYER_TRANSIT_COLOR,
              "circle-stroke-width": 0,
              "circle-emissive-strength": 1,
            }}
          />
          {transitIconReady && (
            <Layer
              id="stops-symbol"
              type="symbol"
              slot="top"
              beforeId={placesBeforeId}
              minzoom={STOP_BADGE_ZOOM}
              layout={{
                "icon-image": "transit-badge",
                "icon-size": [
                  "interpolate", ["linear"], ["zoom"],
                  STOP_BADGE_ZOOM, 0.55,
                  18, 0.9,
                ],
                "icon-allow-overlap": true,
                "icon-ignore-placement": true,
              }}
            />
          )}
        </Source>
      )}

      {/* ── Hospitals, pharmacies, libraries ──────────────────────── */}
      {amenities && showAmenities && amenityIconsReady && (
        <Source id="amenities" type="geojson" data={amenities}>
          <Layer
            id="amenities-symbol"
            type="symbol"
            slot="top"
            beforeId={placesBeforeId}
            filter={["in", ["get", "kind"], ["literal", visibleAmenities]]}
            layout={{
              "icon-image": ["concat", ["get", "kind"], "-badge"],
              "icon-size": [
                "interpolate", ["linear"], ["zoom"],
                10, 0.45,
                14, 0.75,
                18, 1,
              ],
              "icon-allow-overlap": true,
              "icon-ignore-placement": true,
            }}
          />
        </Source>
      )}

      {/* ── Smoke / walk zones ───────────────────────────────────── */}
      {smokeData && layers.smoke && (
        <Source key={`smoke-${filters.walkMinutes}`} id="smoke" type="geojson" data={smokeData}>
          <Layer
            id="smoke-zones-fill"
            type="fill"
            slot="middle"
            filter={["in", ["get", "role"], ["literal", zoneRoles]]}
            paint={{
              "fill-color": [
                "match", ["get", "role"],
                "transit_zone", LAYER_SMOKE_TRANSIT,
                "grocery_zone", LAYER_SMOKE_GROCERY,
                "#94a3b8",
              ],
              "fill-opacity": 0.12,
              "fill-emissive-strength": 1,
            }}
          />
          <Layer
            id="smoke-zones-outline"
            type="line"
            slot="middle"
            filter={["in", ["get", "role"], ["literal", zoneRoles]]}
            paint={{
              "line-width": 1.5,
              "line-color": ["match", ["get", "role"],
                "transit_zone", LAYER_SMOKE_TRANSIT,
                LAYER_SMOKE_GROCERY,
              ],
              "line-opacity": 0.6,
              "line-emissive-strength": 1,
            }}
          />
          <Layer
            id="smoke-centers"
            type="circle"
            slot="middle"
            filter={["all", ["==", ["get", "role"], "center"], ["in", ["get", "kind"], ["literal", neededKinds(needs)]]]}
            paint={{
              "circle-radius": 5,
              "circle-color": ["match", ["get", "kind"],
                "transit", LAYER_SMOKE_TRANSIT,
                LAYER_SMOKE_GROCERY,
              ],
              "circle-stroke-width": 2,
              "circle-stroke-color": "rgba(0,0,0,0.2)",
              "circle-emissive-strength": 1,
            }}
          />
        </Source>
      )}

      {/* ── Popup ─────────────────────────────────────────────────── */}
      {popupInfo &&
        Number.isFinite(popupInfo.longitude) &&
        Number.isFinite(popupInfo.latitude) && (
        <Popup
          longitude={popupInfo.longitude}
          latitude={popupInfo.latitude}
          anchor="bottom"
          onClose={() => setPopupInfo(null)}
          closeButton={false}
          closeOnClick={false}
          offset={isListingPopup(popupInfo) ? listingPopupOffset(popupInfo.zoom) : POI_POPUP_OFFSET}
          className={
            isListingFeature(popupInfo.properties)
              ? "padestrian-listing-popup"
              : popupInfo.properties.name != null
                ? "padestrian-grocery-popup"
                : "padestrian-map-popup"
          }
        >
          {isListingPopup(popupInfo) ? (
            <div
              onMouseEnter={handleListingPopupMouseEnter}
              onMouseLeave={handleListingPopupMouseLeave}
            >
              {formatPopup(popupInfo)}
            </div>
          ) : (
            formatPopup(popupInfo)
          )}
        </Popup>
      )}
    </Map>
  )
}
