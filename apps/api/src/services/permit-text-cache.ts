import { query } from "@disbursement/database";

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

// Lightweight per-user in-memory cache for the free-text permit fields.
// The permit page asks for suggestions on every open; this avoids repeating the
// DISTINCT queries while keeping the data fresh after any mutation.
const TTL_MS = 60_000;
const cache = new Map<string, { expiresAt: number; values: PermitTextValues }>();

async function loadValues(userId: string): Promise<PermitTextValues> {
  const [projects, entities, sectors, itemNames, itemCodes, equipmentCodes, units, itemNotes, permitNotes] = await Promise.all([
    query<{ value: string }>(
      `SELECT COALESCE(p.project_text, pr.name) AS value
         FROM disbursement_permits p
         LEFT JOIN projects pr ON pr.id = p.project_id
        WHERE p.created_by_user_id = $1
          AND p.deleted_at IS NULL
          AND COALESCE(p.project_text, pr.name) IS NOT NULL
          AND btrim(COALESCE(p.project_text, pr.name)) <> ''
        GROUP BY COALESCE(p.project_text, pr.name)
        ORDER BY MAX(p.created_at) DESC
        LIMIT 200`,
      [userId],
    ),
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
    query<{ value: string }>(
      `SELECT btrim(i.item_name) AS value
         FROM disbursement_items i
         JOIN disbursement_permits p ON p.id = i.permit_id
        WHERE p.created_by_user_id = $1
          AND p.deleted_at IS NULL
          AND i.item_name IS NOT NULL
          AND btrim(i.item_name) <> ''
        GROUP BY btrim(i.item_name)
        ORDER BY MAX(p.created_at) DESC
        LIMIT 200`,
      [userId],
    ),
    query<{ value: string }>(
      `SELECT btrim(i.item_code) AS value
         FROM disbursement_items i
         JOIN disbursement_permits p ON p.id = i.permit_id
        WHERE p.created_by_user_id = $1
          AND p.deleted_at IS NULL
          AND i.item_code IS NOT NULL
          AND btrim(i.item_code) <> ''
        GROUP BY btrim(i.item_code)
        ORDER BY MAX(p.created_at) DESC
        LIMIT 200`,
      [userId],
    ),
    query<{ value: string }>(
      `SELECT btrim(i.equipment_code) AS value
         FROM disbursement_items i
         JOIN disbursement_permits p ON p.id = i.permit_id
        WHERE p.created_by_user_id = $1
          AND p.deleted_at IS NULL
          AND i.equipment_code IS NOT NULL
          AND btrim(i.equipment_code) <> ''
        GROUP BY btrim(i.equipment_code)
        ORDER BY MAX(p.created_at) DESC
        LIMIT 200`,
      [userId],
    ),
    query<{ value: string }>(
      `SELECT btrim(i.unit_text) AS value
         FROM disbursement_items i
         JOIN disbursement_permits p ON p.id = i.permit_id
        WHERE p.created_by_user_id = $1
          AND p.deleted_at IS NULL
          AND i.unit_text IS NOT NULL
          AND btrim(i.unit_text) <> ''
        GROUP BY btrim(i.unit_text)
        ORDER BY MAX(p.created_at) DESC
        LIMIT 200`,
      [userId],
    ),
    query<{ value: string }>(
      `SELECT btrim(i.notes) AS value
         FROM disbursement_items i
         JOIN disbursement_permits p ON p.id = i.permit_id
        WHERE p.created_by_user_id = $1
          AND p.deleted_at IS NULL
          AND i.notes IS NOT NULL
          AND btrim(i.notes) <> ''
        GROUP BY btrim(i.notes)
        ORDER BY MAX(p.created_at) DESC
        LIMIT 200`,
      [userId],
    ),
    query<{ value: string }>(
      `SELECT btrim(p.notes) AS value
         FROM disbursement_permits p
        WHERE p.created_by_user_id = $1
          AND p.deleted_at IS NULL
          AND p.notes IS NOT NULL
          AND btrim(p.notes) <> ''
        GROUP BY btrim(p.notes)
        ORDER BY MAX(p.created_at) DESC
        LIMIT 200`,
      [userId],
    ),
  ]);

  return {
    projects: projects.rows.map((r) => r.value),
    requestingEntities: entities.rows.map((r) => r.value),
    sectors: sectors.rows.map((r) => r.value),
    itemNames: itemNames.rows.map((r) => r.value),
    itemCodes: itemCodes.rows.map((r) => r.value),
    equipmentCodes: equipmentCodes.rows.map((r) => r.value),
    units: units.rows.map((r) => r.value),
    itemNotes: itemNotes.rows.map((r) => r.value),
    permitNotes: permitNotes.rows.map((r) => r.value),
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