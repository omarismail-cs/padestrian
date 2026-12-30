import { DEFAULT_NEEDS, PLACES, neededKinds, type Needs } from "@/lib/places"

export interface Settings {
  needs: Needs
  walkZones: boolean
  kijijiListings: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  needs: DEFAULT_NEEDS,
  walkZones: false,
  kijijiListings: true,
}

const SETTINGS_STORAGE_KEY = "padestrian:settings"

export function loadSettingsFromStorage(): Settings {
  try {
    const stored = JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY) ?? "null")
    if (!stored || typeof stored !== "object") return DEFAULT_SETTINGS
    const bool = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback)
    const needs = { ...DEFAULT_NEEDS }
    for (const { kind } of PLACES) needs[kind] = bool(stored.needs?.[kind], DEFAULT_NEEDS[kind])
    return {
      needs: neededKinds(needs).length > 0 ? needs : DEFAULT_NEEDS,
      walkZones: bool(stored.walkZones, DEFAULT_SETTINGS.walkZones),
      kijijiListings: bool(stored.kijijiListings, DEFAULT_SETTINGS.kijijiListings),
    }
  } catch {
    return DEFAULT_SETTINGS
  }
}

export function saveSettingsToStorage(settings: Settings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings))
  } catch {
    // Storage unavailable (private mode): settings just won't persist
  }
}
