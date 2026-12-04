"use client";

export interface PermitTextValues {
  projects: string[];
  requestingEntities: string[];
  sectors: string[];
  itemNames: string[];
  itemCodes: string[];
  equipmentCodes: string[];
  units: string[];
  itemNotes: string[];
  permitNotes: string[];
}

const STORAGE_KEY = "sarf:permit-text-values:v2";
const TTL_MS = 60_000;

interface StoredValue {
  expiresAt: number;
  values: PermitTextValues;
}

function normalizeTextValues(values: Partial<PermitTextValues> | null | undefined): PermitTextValues {
  return {
    projects: Array.isArray(values?.projects) ? values.projects : [],
    requestingEntities: Array.isArray(values?.requestingEntities) ? values.requestingEntities : [],
    sectors: Array.isArray(values?.sectors) ? values.sectors : [],
    itemNames: Array.isArray(values?.itemNames) ? values.itemNames : [],
    itemCodes: Array.isArray(values?.itemCodes) ? values.itemCodes : [],
    equipmentCodes: Array.isArray(values?.equipmentCodes) ? values.equipmentCodes : [],
    units: Array.isArray(values?.units) ? values.units : [],
    itemNotes: Array.isArray(values?.itemNotes) ? values.itemNotes : [],
    permitNotes: Array.isArray(values?.permitNotes) ? values.permitNotes : [],
  };
}

export function emptyPermitTextValues(): PermitTextValues {
  return normalizeTextValues({});
}

// Fast, session-scoped cache for the free-text permit suggestions. The API
// remains the source of truth; this only avoids repeating the request on every
// navigation and is invalidated after any permit create/update/delete.
export function readCachedTextValues(): PermitTextValues | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredValue;
    if (!parsed || typeof parsed.expiresAt !== "number" || parsed.expiresAt <= Date.now()) {
      window.sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return normalizeTextValues(parsed.values);
  } catch {
    return null;
  }
}

export function writeCachedTextValues(values: PermitTextValues): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ expiresAt: Date.now() + TTL_MS, values }));
  } catch {
    // Storage can be unavailable/disabled; the API value is still used.
  }
}

export function clearCachedTextValues(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}