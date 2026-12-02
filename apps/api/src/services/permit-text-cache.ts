import { query } from "@disbursement/database";

export interface PermitTextValues {
  requestingEntities: string[];
  sectors: string[];
}

// Lightweight per-user in-memory cache for the free-text permit fields.
// The permit page asks for suggestions on every open; this avoids repeating
// the two DISTINCT queries while keeping the data fresh after any mutation.
const TTL_MS = 60_000;
const cache = new Map<string, { expiresAt: number; values: PermitTextValues }>();

async function loadValues(userId: string): Promise<PermitTextValues> {
  const [entities, sectors] = await Promise.all([
    query<{ value: string }>(
      `SELECT requesting_entity_text AS value
         FROM disbursement_permits
        WHERE created_by_user_id = $1
          AND deleted_at IS NULL
          AND requesting_entity_text IS NOT NULL
          AND btrim(requesting_entity_text) <> ''
        GROUP BY requesting_entity_text
        ORDER BY MAX(created_at) DESC
        LIMIT 200`,
      [userId],
    ),
    query<{ value: string }>(
      `SELECT sector_text AS value
         FROM disbursement_permits
        WHERE created_by_user_id = $1
          AND deleted_at IS NULL
          AND sector_text IS NOT NULL
          AND btrim(sector_text) <> ''
        GROUP BY sector_text
        ORDER BY MAX(created_at) DESC
        LIMIT 200`,
      [userId],
    ),
  ]);

  return {
    requestingEntities: entities.rows.map((r) => r.value),
    sectors: sectors.rows.map((r) => r.value),
  };
}

export async function getPermitTextValues(userId: string): Promise<PermitTextValues> {
  const hit = cache.get(userId);
  if (hit && hit.expiresAt > Date.now()) return hit.values;

  const values = await loadValues(userId);
  cache.set(userId, { expiresAt: Date.now() + TTL_MS, values });
  return values;
}

export function invalidatePermitTextValues(userId: string): void {
  cache.delete(userId);
}
