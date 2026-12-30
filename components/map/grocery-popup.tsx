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
