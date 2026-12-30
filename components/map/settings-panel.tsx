"use client"

import type { ReactNode } from "react"
import { ArrowLeft } from "lucide-react"
import { PedestrianToggle } from "@/components/ui/pedestrian-toggle"
import { BASEMAP_OPTIONS, type Basemap } from "@/lib/basemap"
import { PLACES, neededKinds, type PlaceKind } from "@/lib/places"
import type { Settings } from "@/lib/settings"
import { cn } from "@/lib/utils"

interface SettingsPanelProps {
  settings: Settings
  onSettingsChange: (settings: Settings) => void
  basemap: Basemap
  onBasemapChange: (basemap: Basemap) => void
  onClose: () => void
}

function SettingRow({
  label,
  hint,
  icon,
  checked,
  disabled,
  onCheckedChange,
}: {
  label: string
  hint?: string
  icon?: ReactNode
  checked: boolean
  disabled?: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  return (
    <label className="flex items-center justify-between gap-3 py-1.5">
      <span className="flex min-w-0 items-center gap-2.5">
        {icon}
        <span className="min-w-0">
          <span className="block text-sm text-muted-foreground dark:text-zinc-300">{label}</span>
          {hint ? <span className="block text-xs text-muted-foreground">{hint}</span> : null}
        </span>
      </span>
      <PedestrianToggle
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        ariaLabel={hint ? `${label}: ${hint}` : label}
        className="shrink-0"
      />
    </label>
  )
}

export function SettingsPanel({
  settings,
  onSettingsChange,
  basemap,
  onBasemapChange,
  onClose,
}: SettingsPanelProps) {
  const needed = neededKinds(settings.needs)
  const setNeed = (kind: PlaceKind, on: boolean) =>
    onSettingsChange({ ...settings, needs: { ...settings.needs, [kind]: on } })

  return (
    <div className="space-y-6 p-5">
      <div className="flex items-center gap-2">
        <button
          type="button"
          autoFocus
          onClick={onClose}
          className="-ml-2 flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          aria-label="Back to filters"
        >
          <ArrowLeft className="size-4" aria-hidden />
        </button>
        <h2 className="text-sm font-medium text-foreground">Settings</h2>
      </div>

      <section>
        <h3 className="text-sm font-medium text-foreground">What counts as walkable</h3>
        <p className="mb-3 mt-1 text-xs leading-relaxed text-muted-foreground">
          A home is walkable when everything you turn on is within your walk time. At least one has to
          stay on.
        </p>
        <div className="space-y-0.5">
          {PLACES.map(({ kind, label, icon }) => (
            <SettingRow
              key={kind}
              label={label}
              // eslint-disable-next-line @next/next/no-img-element
              icon={<img src={icon} alt="" width={20} height={20} className="size-5 shrink-0" />}
              checked={settings.needs[kind]}
              // Something has to count
              disabled={needed.length === 1 && settings.needs[kind]}
              onCheckedChange={(on) => setNeed(kind, on)}
            />
          ))}
        </div>
      </section>

      <section className="border-t border-border pt-5">
        <h3 className="mb-3 text-sm font-medium text-foreground">Map</h3>
        <div
          role="group"
          aria-label="Map style"
          className="relative mb-3 grid grid-cols-2 rounded-lg bg-secondary p-1"
        >
          {/* Sliding highlight behind the selected option */}
          <span
            aria-hidden
            className="absolute inset-y-1 left-1 rounded-md bg-foreground transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
            style={{
              width: `calc((100% - 0.5rem) / ${BASEMAP_OPTIONS.length})`,
              transform: `translateX(${Math.max(0, BASEMAP_OPTIONS.findIndex((opt) => opt.value === basemap)) * 100}%)`,
            }}
          />
          {BASEMAP_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              aria-pressed={basemap === opt.value}
              onClick={() => onBasemapChange(opt.value)}
              className={cn(
                "relative z-10 py-1.5 text-sm font-medium transition-colors duration-300",
                basemap === opt.value ? "text-background" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <SettingRow
          label="Kijiji listings"
          checked={settings.kijijiListings}
          onCheckedChange={(on) => onSettingsChange({ ...settings, kijijiListings: on })}
        />
        <SettingRow
          label="Walk zones"
          hint="Grocery and transit areas"
          checked={settings.walkZones}
          onCheckedChange={(on) => onSettingsChange({ ...settings, walkZones: on })}
        />
      </section>
    </div>
  )
}
