import { PLACES, type AmenityKind } from "@/lib/places"

const AMENITY_CHIP: Record<AmenityKind, string> = {
  hospital: "bg-blue-500/10 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300",
  pharmacy: "bg-teal-500/10 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300",
  library: "bg-fuchsia-500/10 text-fuchsia-700 dark:bg-fuchsia-500/15 dark:text-fuchsia-300",
}

export function AmenityPopupCard({ properties }: GroceryPopupCardProps) {
  const amenity = PLACES.find((a) => a.kind === properties.kind)
  return (
    <div className="w-full font-sans">
      <p className="text-[15px] font-bold leading-snug text-foreground">{String(properties.name)}</p>
      {amenity && (
        <span className={`mt-2 inline-block rounded-md px-2 py-1 text-xs font-medium ${AMENITY_CHIP[amenity.kind as AmenityKind]}`}>
          {amenity.singular}
          {properties.emergency === true && " with emergency room"}
        </span>
      )}
    </div>
  )
}

function formatShopCategory(shop: unknown): string {
  const value = String(shop || "supermarket").toLowerCase()
  if (value === "wholesale") return "Wholesale"
  if (value === "supermarket") return "Supermarket"
  const label = value.replace(/_/g, " ")
  return label.charAt(0).toUpperCase() + label.slice(1)
}

interface GroceryPopupCardProps {
  properties: Record<string, unknown>
}

export function GroceryPopupCard({ properties }: GroceryPopupCardProps) {
  const name = String(properties.name || properties.brand || "Grocery store").trim()
  const shop = properties.shop

  return (
    <div className="w-full font-sans">
      <p className="text-[15px] font-bold leading-snug text-foreground">
        {name}
      </p>
      {shop ? (
        <span className="mt-2 inline-block rounded-md bg-red-500/10 px-2 py-1 text-xs font-medium text-red-600 dark:bg-[#2A1818] dark:text-[#FCA5A5]">
          {formatShopCategory(shop)}
        </span>
      ) : null}
    </div>
  )
}
