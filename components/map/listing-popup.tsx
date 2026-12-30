import { Apple, BookOpen, Bus, ExternalLink, Hospital, Pill, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { isCustomListing } from "@/lib/custom-listing"
import { estimateWalkMinutes } from "@/lib/nearest-poi"
import { PLACES, walkMatch, type Needs, type PlaceKind, type WalkMatch } from "@/lib/places"

const BADGE: Record<WalkMatch, { label: string; className: string }> = {
  walkable: {
    label: "Walkable",
    className: "bg-brand/15 text-brand-muted dark:bg-brand-surface dark:text-brand",
  },
  grocery: {
    label: "Grocery only",
    className: "bg-amber-500/15 text-amber-800 dark:bg-[#2a1f0e] dark:text-[#FBBF24]",
  },
  some: {
    label: "Partly walkable",
    className: "bg-amber-500/15 text-amber-800 dark:bg-[#2a1f0e] dark:text-[#FBBF24]",
  },
  transit: {
    label: "Transit only",
    className: "bg-violet-500/15 text-violet-700 dark:bg-[#221430] dark:text-[#D8B4FE]",
  },
  none: {
    label: "Not walkable",
    className: "bg-zinc-200 text-zinc-600 dark:bg-[#18181b] dark:text-[#A1A1AA]",
  },
}

const WALK_ICONS: Record<PlaceKind, LucideIcon> = {
  grocery: Apple,
  transit: Bus,
  pharmacy: Pill,
  library: BookOpen,
  hospital: Hospital,
}

interface WalkLine {
  icon: LucideIcon
  label: string
  minutes: number
  name: string
  near: boolean
}

/** "~6 min · Loblaws" rows for the nearest of each place that counts. */
function walkLines(props: Record<string, unknown>, needs: Needs): WalkLine[] {
  const budget = Number(props.walk_minutes) || 10
  const lines: WalkLine[] = []
  const add = (icon: LucideIcon, label: string, meters: unknown, name: unknown, near: unknown) => {
    const m = Number(meters)
    if (meters == null || !Number.isFinite(m) || !name) return
    lines.push({
      icon,
      label,
      minutes: estimateWalkMinutes(m, Boolean(near), budget),
      name: String(name),
      near: Boolean(near),
    })
  }
  for (const { kind, singular } of PLACES) {
    if (!needs[kind]) continue
    add(
      WALK_ICONS[kind],
      `Nearest ${singular.toLowerCase()}`,
      props[`nearest_${kind}_m`],
      props[`nearest_${kind}_name`],
      props[`near_${kind}`],
    )
  }
  return lines
}

function stripNeighborhood(address: string, neighborhood?: string | null): string {
  if (!neighborhood?.trim()) return address.trim()
  const escaped = neighborhood.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return address
    .replace(new RegExp(`,\\s*${escaped}\\s*,`, "gi"), ",")
    .replace(new RegExp(`,\\s*${escaped}\\s*$`, "gi"), "")
    .replace(new RegExp(`^${escaped}\\s*,\\s*`, "gi"), "")
    .replace(/,\s*,/g, ",")
    .replace(/^,\s*|\s*,$/g, "")
    .trim()
}

function splitAddressLines(
  address: string,
  neighborhood?: string | null,
): { street: string; cityLine: string } {
  const cleaned = stripNeighborhood(address, neighborhood)
  const parts = cleaned
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)

  if (parts.length === 0) return { street: address, cityLine: "" }
  if (parts.length === 1) return { street: parts[0], cityLine: "" }

  return {
    street: parts[0],
    cityLine: parts.slice(1).join(", "),
  }
}

function formatBedrooms(bedrooms: unknown): string {
  const n = Number(bedrooms)
  if (n === 0) return "Studio"
  if (!Number.isFinite(n)) return ""
  return `${n} bed${n === 1 ? "" : "s"}`
}

function formatBathrooms(bathrooms: unknown): string | null {
  const n = Number(bathrooms)
  if (!Number.isFinite(n) || n <= 0) return null
  return `${n} bath${n === 1 ? "" : "s"}`
}

function kijijiListingUrl(properties: Record<string, unknown>): string | null {
  const url = String(properties.url ?? "").trim()
  if (!url || !url.includes("kijiji.ca")) return null

  const source = String(properties.source ?? "").toLowerCase()
  const id = String(properties.id ?? "")
  if (source === "kijiji" || source === "kijiji-saved" || id.startsWith("kijiji-")) return url

  return null
}

interface ListingPopupCardProps {
  properties: Record<string, unknown>
  showBadge: boolean
  needs: Needs
}

export function ListingPopupCard({ properties, showBadge, needs }: ListingPopupCardProps) {
  const custom = isCustomListing(properties.source)
  const rent = Number(properties.rent_cad)
  const contactPrice = Boolean(properties.price_contact)
  const showRent = !custom && Number.isFinite(rent) && rent > 0
  const showContact = !custom && !showRent && contactPrice
  const beds = formatBedrooms(properties.bedrooms)
  const baths = formatBathrooms(properties.bathrooms)
  const badge = BADGE[walkMatch(properties)]
  const walks = showBadge ? walkLines(properties, needs) : []

  const rawAddress = String(properties.address || properties.title || "").trim()
  const { street, cityLine } = splitAddressLines(
    rawAddress,
    properties.neighborhood != null ? String(properties.neighborhood) : null,
  )

  const unitParts = [beds, baths].filter(Boolean)
  const listingUrl = kijijiListingUrl(properties)

  return (
    <div className="w-max max-w-[min(320px,calc(100vw-2rem))] font-sans">
      {showBadge ? (
        <span
          className={cn(
            "mb-3 inline-block rounded-md px-2 py-1 text-xs font-medium",
            badge.className,
          )}
        >
          {badge.label}
        </span>
      ) : null}

      {walks.length > 0 ? (
        <ul className="mb-4 space-y-1.5" aria-label="Estimated walk times">
          {walks.map(({ icon: Icon, label, minutes, name, near }, i) => (
            <li
              key={i}
              className={cn(
                "flex items-center gap-2 text-xs",
                near ? "text-foreground" : "text-muted-foreground/70",
              )}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="sr-only">{label}:</span>
              <span className="shrink-0 font-medium tabular-nums">~{minutes} min</span>
              <span className="min-w-0 truncate text-muted-foreground">· {name}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {showRent ? (
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-xl font-bold tracking-tight text-foreground">
            ${rent.toLocaleString()}
          </span>
          <span className="text-sm font-normal text-muted-foreground">/mo</span>
          {unitParts.length > 0 ? (
            <span className="text-sm font-normal text-muted-foreground">
              · {unitParts.join(" · ")}
            </span>
          ) : null}
        </div>
      ) : showContact ? (
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-xl font-bold tracking-tight text-foreground">Contact</span>
          <span className="text-sm font-normal text-muted-foreground">for price</span>
          {unitParts.length > 0 ? (
            <span className="text-sm font-normal text-muted-foreground">
              · {unitParts.join(" · ")}
            </span>
          ) : null}
        </div>
      ) : null}

      {(street || cityLine) && (
        <>
          {showRent || showContact ? (
            <hr className="my-4 border-0 border-t border-border" />
          ) : showBadge ? (
            <hr className="my-4 border-0 border-t border-border" />
          ) : null}
          <div
            className={cn(
              "space-y-0.5 text-sm text-muted-foreground",
              listingUrl ? "" : "pb-0.5",
            )}
          >
            {street ? <p>{street}</p> : null}
            {cityLine ? <p>{cityLine}</p> : null}
          </div>
        </>
      )}

      {listingUrl ? (
        <a
          href={listingUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="listing-popup-cta mt-4"
        >
          View listing
          <ExternalLink width={12} height={12} aria-hidden />
        </a>
      ) : null}
    </div>
  )
}
