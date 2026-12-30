import type { FeatureCollection } from "geojson"
import { walkThresholdMeters } from "@/lib/score-point"

export type PlaceKind = "grocery" | "transit" | "pharmacy" | "library" | "hospital"
export type AmenityKind = Exclude<PlaceKind, "grocery" | "transit">

export const PLACES: { kind: PlaceKind; label: string; singular: string; icon: string }[] = [
  { kind: "grocery", label: "Grocery stores", singular: "Grocery store", icon: "/images/grocery-badge.png" },
  { kind: "transit", label: "Transit stops", singular: "Transit stop", icon: "/images/transit-badge.png" },
  { kind: "pharmacy", label: "Pharmacies", singular: "Pharmacy", icon: "/images/pharmacy-badge.png" },
  { kind: "library", label: "Libraries", singular: "Library", icon: "/images/library-badge.png" },
  { kind: "hospital", label: "Hospitals", singular: "Hospital", icon: "/images/hospital-badge.png" },
]

export const AMENITY_KINDS: AmenityKind[] = ["pharmacy", "library", "hospital"]

/** Which places a home must be near to count as walkable */
export type Needs = Record<PlaceKind, boolean>

export const DEFAULT_NEEDS: Needs = {
  grocery: true,
  transit: true,
  pharmacy: false,
  library: false,
  hospital: false,
}

export function neededKinds(needs: Needs): PlaceKind[] {
  return PLACES.map((p) => p.kind).filter((kind) => needs[kind])
}

export function isDefaultNeeds(needs: Needs): boolean {
  return PLACES.every(({ kind }) => needs[kind] === DEFAULT_NEEDS[kind])
}

/** "grocery stores, transit stops and libraries" */
export function describeNeeds(needs: Needs): string {
  const labels = PLACES.filter((p) => needs[p.kind]).map((p) => p.label.toLowerCase())
  if (labels.length < 2) return labels.join("")
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`
}

/** "grocery" and "transit" only apply to the default pair; other choices use "some" */
export type WalkMatch = "walkable" | "grocery" | "transit" | "some" | "none"

export function walkMatch(props: Record<string, unknown>): WalkMatch {
  if (props.walk_match) return props.walk_match as WalkMatch
  if (props.eligible) return "walkable"
  if (props.near_grocery) return "grocery"
  if (props.near_transit) return "transit"
  return "none"
}

/** Set `eligible` and `walk_match` from the chosen places, using scores and nearest distances already on each feature. */
export function applyNeeds(fc: FeatureCollection, needs: Needs): FeatureCollection {
  const kinds = neededKinds(needs)
  const isDefault = isDefaultNeeds(needs)

  const features = fc.features.map((feature) => {
    const p = feature.properties ?? {}
    const limit = walkThresholdMeters(Number(p.walk_minutes) || 10)
    const near: Record<string, boolean> = {}
    for (const kind of AMENITY_KINDS) {
      const meters = p[`nearest_${kind}_m`]
      near[`near_${kind}`] = typeof meters === "number" && meters <= limit
    }
    const all = { ...p, ...near } as Record<string, unknown>
    const met = kinds.filter((kind) => all[`near_${kind}`]).length
    const eligible = met === kinds.length

    let match: WalkMatch = "none"
    if (eligible) match = "walkable"
    else if (isDefault) match = walkMatch({ near_grocery: p.near_grocery, near_transit: p.near_transit })
    else if (met > 0) match = "some"

    return { ...feature, properties: { ...all, eligible, walk_match: match } }
  })
  return { ...fc, features }
}
