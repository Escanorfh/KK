import { query } from "@disbursement/database";

export type ReferenceTable = "projects" | "sectors" | "requesting_entities" | "units";

export interface ReferenceDataRow {
  id: string;
  name: string;
  is_active: boolean;
  is_default?: boolean;
  created_by_user_id: string;
  updated_by_user_id: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

const ALLOWED: Record<ReferenceTable, true> = {
  projects: true,
  sectors: true,
  requesting_entities: true,
  units: true,
};

function assertTable(table: string): asserts table is ReferenceTable {
  if (!(table in ALLOWED)) throw new Error("Invalid reference table");
}

export async function listReferenceData(
  table: ReferenceTable,
  opts: { includeInactive?: boolean } = {},
): Promise<ReferenceDataRow[]> {
  assertTable(table);
  const where = opts.includeInactive ? "WHERE deleted_at IS NULL" : "WHERE deleted_at IS NULL AND is_active = TRUE";
  const orderBy = table === "requesting_entities" ? "ORDER BY is_default DESC, name ASC" : "ORDER BY name ASC";
  const result = await query<ReferenceDataRow>(
    `SELECT * FROM ${table} ${where} ${orderBy}`,
  );
  return result.rows;
}

export async function getReferenceDataById(table: ReferenceTable, id: string): Promise<ReferenceDataRow | null> {
  assertTable(table);
  const result = await query<ReferenceDataRow>(`SELECT * FROM ${table} WHERE id = $1 AND deleted_at IS NULL LIMIT 1`, [id]);
  return result.rows[0] ?? null;
}

export async function createReferenceData(
  table: ReferenceTable,
  input: { name: string; isActive?: boolean; userId: string },
): Promise<ReferenceDataRow> {
  assertTable(table);
  const hasIsDefault = table === "requesting_entities";
  const cols = hasIsDefault
    ? "(name, is_active, is_default, created_by_user_id, updated_by_user_id)"
    : "(name, is_active, created_by_user_id, updated_by_user_id)";
  const vals = hasIsDefault ? "($1, $2, FALSE, $3, $3)" : "($1, $2, $3, $3)";
  const params = [input.name, input.isActive ?? true, input.userId];
  const result = await query<ReferenceDataRow>(
    `INSERT INTO ${table} ${cols} VALUES ${vals} RETURNING *`,
    params,
  );
  const row = result.rows[0];
  if (!row) throw new Error("Failed to create reference data");
  return row;
}

export async function updateReferenceData(
  table: ReferenceTable,
  id: string,
  input: { name?: string; isActive?: boolean; userId: string },
): Promise<ReferenceDataRow | null> {
  assertTable(table);
  const sets: string[] = ["updated_by_user_id = $2", "updated_at = NOW()"];
  const params: unknown[] = [id, input.userId];
  if (input.name !== undefined) {
    params.push(input.name);
    sets.push(`name = $${params.length}`);
  }
  if (input.isActive !== undefined) {
    params.push(input.isActive);
    sets.push(`is_active = $${params.length}`);
  }
  const result = await query<ReferenceDataRow>(
    `UPDATE ${table} SET ${sets.join(", ")} WHERE id = $1 AND deleted_at IS NULL RETURNING *`,
    params,
  );
  return result.rows[0] ?? null;
}

export async function softDeleteReferenceData(
  table: ReferenceTable,
  id: string,
  userId: string,
): Promise<ReferenceDataRow | null> {
  assertTable(table);
  const result = await query<ReferenceDataRow>(
    `UPDATE ${table}
     SET is_active = FALSE, deleted_at = NOW(), updated_at = NOW(), updated_by_user_id = $2
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING *`,
    [id, userId],
  );
  return result.rows[0] ?? null;
}