import { isCustomListing } from "@/lib/custom-listing"
import type { WalkMinutes } from "@/lib/score-point"

export interface ListingFilterState {
  walkableOnly: boolean
  walkMinutes: WalkMinutes
  maxRent: number
  beds: string[]
  baths: string[]
}

export interface ListingLayerState {
  kijijiListings: boolean
}

function passesSourceToggles(
  source: unknown,
  layers: ListingLayerState,
): boolean {
  return isCustomListing(source) || layers.kijijiListings
}

function selectedTokens(values: string[] | undefined): string[] {
  return Array.isArray(values) && values.length > 0 ? values : ["any"]
}

function bathroomsMatchToken(bathrooms: number, token: string): boolean {
  if (!Number.isFinite(bathrooms) || bathrooms <= 0) return false
  if (token === "3") return bathrooms >= 3
  const n = Number.parseInt(token, 10)
  if (!Number.isFinite(n)) return false
  return bathrooms >= n && bathrooms < n + 1
}

function passesRentBedAndBathFilters(
  properties: Record<string, unknown>,
  filters: ListingFilterState,
): boolean {
  if (isCustomListing(properties.source)) return true

  if (filters.maxRent < 3500 && Number(properties.rent_cad) > filters.maxRent) {
    return false
  }

  const selectedBeds = selectedTokens(filters.beds)
  if (!selectedBeds.includes("any")) {
    const beds = Number(properties.bedrooms)
    const bedMatch = selectedBeds.some((bed) => {
      if (bed === "3") return beds >= 3
      return beds === Number.parseInt(bed, 10)
    })
    if (!bedMatch) return false
  }

  const selectedBaths = selectedTokens(filters.baths)
  if (!selectedBaths.includes("any")) {
    const baths = Number(properties.bathrooms)
    if (!selectedBaths.some((token) => bathroomsMatchToken(baths, token))) {
      return false
    }
  }

  return true
}

export function passesListingFilters(
  properties: Record<string, unknown>,
  filters: ListingFilterState,
  layers: ListingLayerState,
): boolean {
  if (!passesSourceToggles(properties.source, layers)) return false
  if (filters.walkableOnly && !properties.eligible) return false
  return passesRentBedAndBathFilters(properties, filters)
}

/** Mapbox GL filter for listings-symbol layer */
export function buildListingMapFilter(
  filters: ListingFilterState,
  layers: ListingLayerState,
): unknown {
  const exprs: unknown[] = ["all"]

  if (!layers.kijijiListings) {
    exprs.push(["==", ["get", "source"], "custom"])
  }

  if (filters.walkableOnly) {
    exprs.push(["==", ["get", "eligible"], true])
  }

  if (filters.maxRent < 3500) {
    exprs.push([
      "any",
      ["==", ["get", "source"], "custom"],
      ["<=", ["get", "rent_cad"], filters.maxRent],
    ])
  }

  const selectedBeds = selectedTokens(filters.beds)
  if (!selectedBeds.includes("any")) {
    const clauses = selectedBeds.map((bed) => {
      if (bed === "3") return ([">=", ["get", "bedrooms"], 3] as const)
      return (["==", ["get", "bedrooms"], Number.parseInt(bed, 10)] as const)
    })
    const bedClause =
      clauses.length === 1 ? clauses[0] : (["any", ...clauses] as const)
    exprs.push(["any", ["==", ["get", "source"], "custom"], bedClause])
  }

  const selectedBaths = selectedTokens(filters.baths)
  if (!selectedBaths.includes("any")) {
    const clauses = selectedBaths.map((token) => {
      if (token === "3") {
        return ([">=", ["to-number", ["get", "bathrooms"]], 3] as const)
      }
      const n = Number.parseInt(token, 10)
      return ([
        "all",
        [">=", ["to-number", ["get", "bathrooms"]], n],
        ["<", ["to-number", ["get", "bathrooms"]], n + 1],
      ] as const)
    })
    const bathClause =
      clauses.length === 1 ? clauses[0] : (["any", ...clauses] as const)
    exprs.push(["any", ["==", ["get", "source"], "custom"], bathClause])
  }

  return exprs.length === 1 ? true : exprs
}

export function isListingFeature(properties: Record<string, unknown>): boolean {
  if (isCustomListing(properties.source)) return true
  return properties.rent_cad != null
}
