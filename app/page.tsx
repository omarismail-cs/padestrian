"use client"

import { useState, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react"
import { flushSync } from "react-dom"
import dynamic from "next/dynamic"
import type { Feature, FeatureCollection, Point } from "geojson"
import { FilterPanel } from "@/components/map/filter-panel"
import type { MapFocusListing } from "@/components/map/map-view"
import { geocodeAddress, type GeocodeResult } from "@/lib/geocode"
import {
  buildCustomListingFeature,
  clearCustomAddressStorage,
  loadCustomAddressFromStorage,
  saveCustomAddressToStorage,
} from "@/lib/custom-listing"
import {
  DEFAULT_BASEMAP,
  loadBasemapFromStorage,
  saveBasemapToStorage,
  type Basemap,
} from "@/lib/basemap"
import type { PlaceKind } from "@/lib/places"
import {
  DEFAULT_SETTINGS,
  loadSettingsFromStorage,
  saveSettingsToStorage,
  type Settings,
} from "@/lib/settings"
import type { KijijiListItem } from "@/lib/kijiji-listings"
import {
  applyScoreToSavedFeature,
  loadSavedKijijiImportsFromStorage,
  removeSavedKijijiImport,
  saveSavedKijijiImportsToStorage,
  upsertSavedKijijiImports,
} from "@/lib/saved-kijiji-imports"
import { scorePoint, ScoringDataError, type WalkMinutes } from "@/lib/score-point"

const MapView = dynamic(
  () => import("@/components/map/map-view").then((mod) => mod.MapView),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-full flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-foreground/20 border-t-foreground rounded-full animate-spin" />
          <span className="text-sm text-muted-foreground">Loading map...</span>
        </div>
      </div>
    ),
  },
)

export default function Page() {
  const [theme, setTheme] = useState<"light" | "dark">("dark")
  // null until read from storage, so the map is created with the saved style
  const [basemap, setBasemap] = useState<Basemap | null>(null)
  const [filters, setFilters] = useState({
    walkableOnly: false,
    walkMinutes: 10 as WalkMinutes,
    maxRent: 3500,
    beds: ["any"],
    baths: ["any"],
  })

  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
  // Pins on the map: only for looking, separate from what the settings count as walkable
  const [places, setPlaces] = useState<Record<PlaceKind, boolean>>({
    grocery: true,
    transit: false,
    pharmacy: false,
    library: false,
    hospital: false,
  })

  const layers = useMemo(
    () => ({ places, smoke: settings.walkZones, kijijiListings: settings.kijijiListings }),
    [places, settings.walkZones, settings.kijijiListings],
  )

  const [stats, setStats] = useState({
    total: 0,
    walkable: 0,
  })

  const [listingsData, setListingsData] = useState<FeatureCollection | null>(null)
  const [listingsUpdatedAt, setListingsUpdatedAt] = useState<string | null>(null)
  const [customListing, setCustomListing] = useState<Feature<Point> | null>(null)
  const [savedKijijiImports, setSavedKijijiImports] = useState<Feature<Point>[]>([])
  const [isCheckingAddress, setIsCheckingAddress] = useState(false)
  const [addressError, setAddressError] = useState<string | null>(null)
  const [flyToCustomKey, setFlyToCustomKey] = useState(0)
  const [focusListing, setFocusListing] = useState<MapFocusListing | null>(null)
  const [focusListingKey, setFocusListingKey] = useState(0)
  const [scoreAttempt, setScoreAttempt] = useState(0)
  const [selectedKijijiId, setSelectedKijijiId] = useState<string | null>(null)

  useEffect(() => {
    setSettings(loadSettingsFromStorage())
    setBasemap(loadBasemapFromStorage())
  }, [])

  useEffect(() => {
    const stored = loadCustomAddressFromStorage()
    if (stored) setCustomListing(stored)
    setSavedKijijiImports(loadSavedKijijiImportsFromStorage())
  }, [])

  useEffect(() => {
    if (!customListing) return
    const coords = customListing.geometry?.coordinates
    if (!coords || coords.length < 2) return

    const storedMinutes = Number(customListing.properties?.walk_minutes)
    if (storedMinutes === filters.walkMinutes) return

    let cancelled = false
    const lon = Number(coords[0])
    const lat = Number(coords[1])
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return

    void (async () => {
      try {
        const score = await scorePoint(lon, lat, filters.walkMinutes)
        const label = String(customListing.properties?.address ?? "Your location")
        const feature = buildCustomListingFeature({ label, lon, lat }, score)
        if (!cancelled) {
          setCustomListing(feature)
          saveCustomAddressToStorage(feature)
        }
      } catch {
        // Keep existing custom pin if rescoring fails
      }
    })()

    return () => {
      cancelled = true
    }
  }, [filters.walkMinutes, customListing, scoreAttempt])

  useEffect(() => {
    if (!savedKijijiImports.length) return

    const needsRescore = savedKijijiImports.some(
      (f) => Number(f.properties?.walk_minutes) !== filters.walkMinutes,
    )
    if (!needsRescore) return

    let cancelled = false
    void (async () => {
      try {
        const rescored = await Promise.all(
          savedKijijiImports.map(async (feature) => {
            const coords = feature.geometry?.coordinates
            if (!coords || coords.length < 2) return feature
            const lon = Number(coords[0])
            const lat = Number(coords[1])
            if (!Number.isFinite(lon) || !Number.isFinite(lat)) return feature
            const score = await scorePoint(lon, lat, filters.walkMinutes)
            return applyScoreToSavedFeature(feature, score)
          }),
        )
        if (!cancelled) {
          setSavedKijijiImports(rescored)
          saveSavedKijijiImportsToStorage(rescored)
        }
      } catch {
        // Keep existing saved imports if rescoring fails
      }
    })()

    return () => {
      cancelled = true
    }
  }, [filters.walkMinutes, savedKijijiImports, scoreAttempt])

  // Layout effect: the theme fade needs the class set before it takes its snapshot
  useLayoutEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark")
  }, [theme])

  const handleSettingsChange = useCallback((next: Settings) => {
    setSettings(next)
    saveSettingsToStorage(next)
  }, [])

  const handleBasemapChange = useCallback((next: Basemap) => {
    setBasemap(next)
    saveBasemapToStorage(next)
  }, [])

  const themeFadeRef = useRef<ViewTransition | null>(null)

  const handleThemeToggle = useCallback(() => {
    const toggle = () => setTheme((prev) => (prev === "dark" ? "light" : "dark"))
    if (
      !document.startViewTransition ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      toggle()
      return
    }
    // Fade a snapshot of the old theme out, so the map can restyle underneath without visible stutter
    const root = document.documentElement
    root.classList.add("theme-fade")
    const fade = document.startViewTransition(() => flushSync(toggle))
    themeFadeRef.current = fade
    fade.ready.catch(() => {}) // rejects when a second click skips this fade
    void fade.finished.finally(() => {
      if (themeFadeRef.current === fade) root.classList.remove("theme-fade")
    })
  }, [])

  const handleStatsUpdate = useCallback((total: number, walkable: number) => {
    setStats({ total, walkable })
  }, [])

  const handleListingsChange = useCallback((fc: FeatureCollection) => {
    setListingsData(fc)
    const ts = (fc as FeatureCollection & { generated_at?: string }).generated_at
    if (ts) setListingsUpdatedAt(ts)
  }, [])

  const applyGeocodedAddress = useCallback(async (geocoded: GeocodeResult) => {
    setIsCheckingAddress(true)
    setAddressError(null)
    try {
      const score = await scorePoint(geocoded.lon, geocoded.lat, filters.walkMinutes)
      const feature = buildCustomListingFeature(geocoded, score)
      setCustomListing(feature)
      saveCustomAddressToStorage(feature)
      setFlyToCustomKey((k) => k + 1)
    } catch (err) {
      if (err instanceof ScoringDataError) {
        setAddressError(err.message)
      } else if (err instanceof Error && err.message.includes("Mapbox")) {
        setAddressError(err.message)
      } else {
        setAddressError("Could not check that address. Try again.")
      }
    } finally {
      setIsCheckingAddress(false)
    }
  }, [filters.walkMinutes])

  const handleCheckAddressQuery = useCallback(
    async (query: string) => {
      const geocoded = await geocodeAddress(query)
      if (!geocoded) {
        setAddressError("Address not found in Ottawa. Try a full street address.")
        return
      }
      await applyGeocodedAddress(geocoded)
    },
    [applyGeocodedAddress],
  )

  const handleClearCustomAddress = useCallback(() => {
    setCustomListing(null)
    clearCustomAddressStorage()
    setAddressError(null)
  }, [])

  const handleLocateMe = useCallback(
    async (lon: number, lat: number) => {
      await applyGeocodedAddress({ label: "Your location", lon, lat })
    },
    [applyGeocodedAddress],
  )

  const handleFocusKijijiListing = useCallback(
    (item: KijijiListItem) => {
      if (!layers.kijijiListings) {
        handleSettingsChange({ ...settings, kijijiListings: true })
      }
      setSelectedKijijiId(item.id)
      setFocusListing({
        lon: item.lon,
        lat: item.lat,
        properties: item.properties,
      })
      setFocusListingKey((k) => k + 1)
    },
    [layers.kijijiListings, settings, handleSettingsChange],
  )

  const handleImportedKijiji = useCallback((features: Feature<Point>[]) => {
    const next = upsertSavedKijijiImports(features)
    setSavedKijijiImports(next)
    const first = features[0]
    const coords = first?.geometry?.coordinates
    if (first && coords && coords.length >= 2) {
      setSelectedKijijiId(String(first.properties?.id ?? first.id ?? ""))
      setFocusListing({
        lon: Number(coords[0]),
        lat: Number(coords[1]),
        properties: first.properties ?? {},
      })
      setFocusListingKey((k) => k + 1)
    }
  }, [])

  const handleRemoveSavedKijiji = useCallback((id: string) => {
    const next = removeSavedKijijiImport(id)
    setSavedKijijiImports(next)
    if (selectedKijijiId === id) setSelectedKijijiId(null)
  }, [selectedKijijiId])

  return (
    <main className="relative w-full h-dvh overflow-hidden bg-background">
      {basemap && (
        <MapView
          filters={filters}
          layers={layers}
          needs={settings.needs}
          onStatsUpdate={handleStatsUpdate}
          theme={theme}
          basemap={basemap}
          customListing={customListing}
          savedKijijiImports={savedKijijiImports}
          flyToCustomKey={flyToCustomKey}
          onListingsChange={handleListingsChange}
          focusListing={focusListing}
          focusListingKey={focusListingKey}
          onLocateMe={handleLocateMe}
          scoreAttempt={scoreAttempt}
          onRetryScoring={() => setScoreAttempt((n) => n + 1)}
        />
      )}
      <FilterPanel
        filters={filters}
        onFiltersChange={setFilters}
        places={places}
        onPlacesChange={setPlaces}
        settings={settings}
        onSettingsChange={handleSettingsChange}
        stats={stats}
        theme={theme}
        onThemeToggle={handleThemeToggle}
        basemap={basemap ?? DEFAULT_BASEMAP}
        onBasemapChange={handleBasemapChange}
        checkedAddress={
          customListing ? String(customListing.properties?.address || "Your location") : null
        }
        isCheckingAddress={isCheckingAddress}
        addressError={addressError}
        onCheckAddressQuery={handleCheckAddressQuery}
        onClearCustomAddress={handleClearCustomAddress}
        listingsData={listingsData}
        listingsUpdatedAt={listingsUpdatedAt ?? undefined}
        onFocusKijijiListing={handleFocusKijijiListing}
        selectedKijijiId={selectedKijijiId}
        savedKijijiImports={savedKijijiImports}
        onImportedKijiji={handleImportedKijiji}
        onRemoveSavedKijiji={handleRemoveSavedKijiji}
      />
    </main>
  )
}
