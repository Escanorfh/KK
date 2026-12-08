import { query, withTransaction } from "@disbursement/database";
import type { PoolClient } from "@disbursement/database";
import { writeAuditLogWithClient } from "./audit.repository";
import { invalidatePermitTextValues } from "../services/permit-text-cache";

export interface PermitItemRow {
  id: string;
  permit_id: string;
  line_number: number;
  item_name: string;
  item_code: string | null;
  equipment_code: string | null;
  quantity: number | null;
  unit_id: string | null;
  unit_text: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface PermitRow {
  id: string;
  permit_number: string;
  permit_date: string;
  project_id: string | null;
  sector_id: string | null;
  requesting_entity_id: string | null;
  sector_text: string | null;
  requesting_entity_text: string | null;
  project_text: string | null;
  notes: string | null;
  created_by_user_id: string;
  updated_by_user_id: string;
  created_by_device_id: string | null;
  updated_by_device_id: string | null;
  version: number;
  deleted_at: string | null;
  deleted_by_user_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface PermitListRow extends PermitRow {
  project_name: string;
  sector_name: string | null;
  requesting_entity_name: string;
  creator_display_name: string;
  item_count: number;
}

export interface PermitDetail extends PermitListRow {
  items: PermitItemRow[];
}

export interface CreatePermitInput {
  permitNumber: string;
  permitDate: string;
  projectId?: string | null;
  projectText?: string | null;
  sectorId?: string | null;
  requestingEntityId?: string | null;
  sectorText?: string | null;
  requestingEntityText?: string | null;
  notes?: string | null;
  items: Array<{
    itemName: string;
    itemCode?: string | null;
    equipmentCode?: string | null;
    quantity?: number | null;
    unitId?: string | null;
    unitText?: string | null;
    notes?: string | null;
  }>;
  userId: string;
  deviceId?: string | null;
}

export interface UpdatePermitInput extends CreatePermitInput {
  version: number;
}

function mapItemParams(permitId: string, items: CreatePermitInput["items"]) {
  return items.map((item, idx) => ({
    permitId,
    lineNumber: idx + 1,
    itemName: item.itemName,
    itemCode: item.itemCode ?? null,
    equipmentCode: item.equipmentCode ?? null,
    quantity: item.quantity ?? null,
    unitId: item.unitId ?? null,
    unitText: item.unitText ?? null,
    notes: item.notes ?? null,
  }));
}

async function insertItems(client: PoolClient, permitId: string, items: CreatePermitInput["items"]) {
  const mapped = mapItemParams(permitId, items);
  for (const item of mapped) {
    await client.query(
      `INSERT INTO disbursement_items
        (permit_id, line_number, item_name, item_code, quantity, unit_id, unit_text, equipment_code, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [item.permitId, item.lineNumber, item.itemName, item.itemCode, item.quantity, item.unitId, item.unitText, item.equipmentCode, item.notes],
    );
  }
}

async function getPermitItems(client: PoolClient | null, permitId: string): Promise<PermitItemRow[]> {
  const sql = `SELECT di.id, di.permit_id, di.line_number, di.item_name, di.item_code, di.equipment_code, di.quantity::float AS quantity,
                      di.unit_id, COALESCE(di.unit_text, u.name) AS unit_text, di.notes, di.created_at, di.updated_at
               FROM disbursement_items di
               LEFT JOIN units u ON u.id = di.unit_id
               WHERE di.permit_id = $1
               ORDER BY di.line_number ASC`;
  const res = client ? await client.query<PermitItemRow>(sql, [permitId]) : await query<PermitItemRow>(sql, [permitId]);
  return res.rows;
}

const DETAIL_SELECT = `
  SELECT p.id, p.permit_number, p.permit_date::text AS permit_date, p.project_id, p.sector_id,
         p.requesting_entity_id, p.sector_text, p.requesting_entity_text, p.project_text, p.notes,
         p.created_by_user_id, p.updated_by_user_id,
         p.created_by_device_id, p.updated_by_device_id, p.version, p.deleted_at, p.deleted_by_user_id,
         p.created_at, p.updated_at,
         COALESCE(p.project_text, pr.name) AS project_name,
         COALESCE(p.sector_text, s.name) AS sector_name,
         COALESCE(p.requesting_entity_text, re.name) AS requesting_entity_name,
         u.display_name AS creator_display_name,
         (SELECT COUNT(*)::int FROM disbursement_items di WHERE di.permit_id = p.id) AS item_count
  FROM disbursement_permits p
  LEFT JOIN projects pr ON pr.id = p.project_id
  LEFT JOIN sectors s ON s.id = p.sector_id
  LEFT JOIN requesting_entities re ON re.id = p.requesting_entity_id
  JOIN users u ON u.id = p.created_by_user_id
`;

function permitSnapshot(detail: PermitDetail) {
  return {
    id: detail.id,
    permitNumber: detail.permit_number,
    permitDate: detail.permit_date,
    projectId: detail.project_id,
    projectText: detail.project_text,
    sectorId: detail.sector_id,
    requestingEntityId: detail.requesting_entity_id,
    sectorText: detail.sector_text,
    requestingEntityText: detail.requesting_entity_text,
    notes: detail.notes,
    version: detail.version,
    deletedAt: detail.deleted_at,
    items: detail.items.map((i) => ({
      lineNumber: i.line_number,
      itemName: i.item_name,
      itemCode: i.item_code,
      equipmentCode: i.equipment_code,
      quantity: i.quantity,
      unitId: i.unit_id,
      unitText: i.unit_text,
      notes: i.notes,
    })),
  };
}

export async function createPermit(input: CreatePermitInput): Promise<PermitDetail> {
  const detail = await withTransaction(async (client) => {
    const permitRes = await client.query<PermitRow>(
      `INSERT INTO disbursement_permits
        (permit_number, permit_date, project_id, sector_id, requesting_entity_id,
         project_text, sector_text, requesting_entity_text, notes,
         created_by_user_id, updated_by_user_id, created_by_device_id, updated_by_device_id, version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,1)
       RETURNING *`,
      [
        input.permitNumber,
        input.permitDate,
        input.projectId ?? null,
        input.sectorId ?? null,
        input.requestingEntityId ?? null,
        input.projectText ?? null,
        input.sectorText ?? null,
        input.requestingEntityText ?? null,
        input.notes ?? null,
        input.userId,
        input.userId,
        input.deviceId ?? null,
        input.deviceId ?? null,
      ],
    );
    const permit = permitRes.rows[0];
    if (!permit) throw new Error("Failed to create permit");
    await insertItems(client, permit.id, input.items);
    await updateInventoryBalances(client, input.items, input.userId);
    const detail = await getPermitDetailByIdWithClient(client, permit.id, input.userId);
    if (!detail) throw new Error("Failed to load created permit");

    await writeAuditLogWithClient(client, {
      userId: input.userId,
      deviceId: input.deviceId ?? null,
      action: "permit.created",
      entityType: "disbursement_permit",
      entityId: detail.id,
      metadata: { after: permitSnapshot(detail) },
    });

    return detail;
  });
  invalidatePermitTextValues(input.userId);
  return detail;
}

export async function getPermitDetailById(id: string, userId: string): Promise<PermitDetail | null> {
  const res = await query<PermitListRow>(
    `${DETAIL_SELECT} WHERE p.id = $1 AND p.created_by_user_id = $2 AND p.deleted_at IS NULL`,
    [id, userId],
  );
  const row = res.rows[0];
  if (!row) return null;
  const items = await getPermitItems(null, id);
  return { ...row, items };
}

async function getPermitDetailByIdWithClient(client: PoolClient, id: string, userId: string): Promise<PermitDetail | null> {
  const res = await client.query<PermitListRow>(
    `${DETAIL_SELECT} WHERE p.id = $1 AND p.created_by_user_id = $2 AND p.deleted_at IS NULL`,
    [id, userId],
  );
  const row = res.rows[0];
  if (!row) return null;
  const items = await getPermitItems(client, id);
  return { ...row, items };
}

export interface PermitListFilters {
  q?: string;
  permitNumber?: string;
  itemName?: string;
  itemCode?: string;
  equipmentCode?: string;
  projectId?: string;
  projectText?: string;
  sectorId?: string;
  requestingEntityId?: string;
  sectorText?: string;
  requestingEntityText?: string;
  dateFrom?: string;
  dateTo?: string;
  includeDeleted?: boolean;
  includeItems?: boolean;
  limit?: number;
  offset?: number;
}

export async function listPermits(filters: PermitListFilters, userId: string): Promise<{ rows: PermitListRow[] | PermitDetail[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [userId];
  where.push(`p.created_by_user_id = $1`);
  if (!filters.includeDeleted) where.push("p.deleted_at IS NULL");
  if (filters.permitNumber) { params.push(`%${filters.permitNumber}%`); where.push(`p.permit_number ILIKE $${params.length}`); }
  if (filters.itemName) { params.push(`%${filters.itemName}%`); where.push(`EXISTS (SELECT 1 FROM disbursement_items di WHERE di.permit_id = p.id AND di.item_name ILIKE $${params.length})`); }
  if (filters.itemCode) { params.push(`%${filters.itemCode}%`); where.push(`EXISTS (SELECT 1 FROM disbursement_items di WHERE di.permit_id = p.id AND di.item_code ILIKE $${params.length})`); }
  if (filters.equipmentCode) { params.push(`%${filters.equipmentCode}%`); where.push(`EXISTS (SELECT 1 FROM disbursement_items di WHERE di.permit_id = p.id AND di.equipment_code ILIKE $${params.length})`); }
  if (filters.q) {
    params.push(`%${filters.q}%`);
    const qIdx = params.length;
    where.push(`(
      p.permit_number ILIKE $${qIdx}
      OR COALESCE(p.project_text, pr.name) ILIKE $${qIdx}
      OR COALESCE(p.requesting_entity_text, re.name) ILIKE $${qIdx}
      OR COALESCE(p.sector_text, s.name) ILIKE $${qIdx}
      OR EXISTS (SELECT 1 FROM disbursement_items di WHERE di.permit_id = p.id AND di.item_name ILIKE $${qIdx})
    )`);
  }
  if (filters.projectId) { params.push(filters.projectId); where.push(`p.project_id = $${params.length}`); }
  if (filters.projectText) { params.push(`%${filters.projectText}%`); where.push(`COALESCE(p.project_text, pr.name) ILIKE $${params.length}`); }
  if (filters.sectorId) { params.push(filters.sectorId); where.push(`p.sector_id = $${params.length}`); }
  if (filters.requestingEntityId) { params.push(filters.requestingEntityId); where.push(`p.requesting_entity_id = $${params.length}`); }
  if (filters.sectorText) { params.push(`%${filters.sectorText}%`); where.push(`COALESCE(p.sector_text, s.name) ILIKE $${params.length}`); }
  if (filters.requestingEntityText) { params.push(`%${filters.requestingEntityText}%`); where.push(`COALESCE(p.requesting_entity_text, re.name) ILIKE $${params.length}`); }
  if (filters.dateFrom) { params.push(filters.dateFrom); where.push(`p.permit_date >= $${params.length}`); }
  if (filters.dateTo) { params.push(filters.dateTo); where.push(`p.permit_date <= $${params.length}`); }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const limit = Math.min(Math.max(filters.limit ?? 50, 1), 200);
  const offset = Math.max(filters.offset ?? 0, 0);

  const countRes = await query<{ count: string }>(
    `SELECT COUNT(*)::text AS count
     FROM disbursement_permits p
     LEFT JOIN projects pr ON pr.id = p.project_id
     LEFT JOIN sectors s ON s.id = p.sector_id
     LEFT JOIN requesting_entities re ON re.id = p.requesting_entity_id
     ${whereSql}`,
    params,
  );
  const total = Number(countRes.rows[0]?.count ?? 0);
  const dataParams = [...params, limit, offset];
  const dataRes = await query<PermitListRow>(
    `${DETAIL_SELECT} ${whereSql} ORDER BY p.permit_date DESC, p.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    dataParams,
  );

  const rows = dataRes.rows;
  if (!filters.includeItems || rows.length === 0) return { rows, total };

  const itemsRes = await query<PermitItemRow>(
    `SELECT di.id, di.permit_id, di.line_number, di.item_name, di.item_code, di.equipment_code, di.quantity::float AS quantity,
            di.unit_id, COALESCE(di.unit_text, u.name) AS unit_text, di.notes, di.created_at, di.updated_at
       FROM disbursement_items di
       LEFT JOIN units u ON u.id = di.unit_id
      WHERE di.permit_id = ANY($1::uuid[])
      ORDER BY di.permit_id ASC, di.line_number ASC`,
    [rows.map((row) => row.id)],
  );
  const itemsByPermit = new Map<string, PermitItemRow[]>();
  for (const item of itemsRes.rows) {
    const list = itemsByPermit.get(item.permit_id) ?? [];
    list.push(item);
    itemsByPermit.set(item.permit_id, list);
  }

  const withItems: PermitDetail[] = rows.map((row) => ({
    ...row,
    items: itemsByPermit.get(row.id) ?? [],
  }));
  return { rows: withItems, total };
}

export type UpdatePermitResult =
  | { ok: true; permit: PermitDetail }
  | { ok: false; reason: "not_found" | "conflict"; current?: PermitDetail };

export async function updatePermit(id: string, input: UpdatePermitInput): Promise<UpdatePermitResult> {
  const result = await withTransaction<UpdatePermitResult>(async (client) => {
    const currentRes = await client.query<PermitRow>(
      `SELECT * FROM disbursement_permits WHERE id = $1 AND created_by_user_id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [id, input.userId],
    );
    const current = currentRes.rows[0];
    if (!current) return { ok: false, reason: "not_found" };
    if (current.version !== input.version) {
      const currentDetail = await getPermitDetailByIdWithClient(client, id, input.userId);
      return { ok: false, reason: "conflict", current: currentDetail ?? undefined };
    }

    const beforeDetail = await getPermitDetailByIdWithClient(client, id, input.userId);

    const updatedRes = await client.query<PermitRow>(
      `UPDATE disbursement_permits SET
         permit_number = $2,
         permit_date = $3,
         project_id = $4,
         sector_id = $5,
         requesting_entity_id = $6,
         project_text = $7,
         sector_text = $8,
         requesting_entity_text = $9,
         notes = $10,
         updated_by_user_id = $11,
         updated_by_device_id = $12,
         version = version + 1,
         updated_at = NOW()
       WHERE id = $1 AND created_by_user_id = $11 AND version = $13
       RETURNING *`,
      [
        id,
        input.permitNumber,
        input.permitDate,
        input.projectId ?? null,
        input.sectorId ?? null,
        input.requestingEntityId ?? null,
        input.projectText ?? null,
        input.sectorText ?? null,
        input.requestingEntityText ?? null,
        input.notes ?? null,
        input.userId,
        input.deviceId ?? null,
        input.version,
      ],
    );
    const updated = updatedRes.rows[0];
    if (!updated) {
      const currentDetail = await getPermitDetailByIdWithClient(client, id, input.userId);
      return { ok: false, reason: "conflict", current: currentDetail ?? undefined };
    }

    await client.query(`DELETE FROM disbursement_items WHERE permit_id = $1`, [id]);
    await insertItems(client, id, input.items);
    const detail = await getPermitDetailByIdWithClient(client, id, input.userId);
    if (!detail) throw new Error("Failed to load updated permit");

    await writeAuditLogWithClient(client, {
      userId: input.userId,
      deviceId: input.deviceId ?? null,
      action: "permit.updated",
      entityType: "disbursement_permit",
      entityId: id,
      metadata: {
        before: beforeDetail ? permitSnapshot(beforeDetail) : null,
        after: permitSnapshot(detail),
      },
    });

    return { ok: true, permit: detail };
  });
  if (result.ok) invalidatePermitTextValues(input.userId);
  return result;
}

export async function softDeletePermit(id: string, userId: string, deviceId?: string | null): Promise<PermitDetail | null> {
  const detail = await withTransaction(async (client) => {
    const before = await getPermitDetailByIdWithClient(client, id, userId);
    if (!before) return null;
    const res = await client.query<PermitRow>(
      `UPDATE disbursement_permits
       SET deleted_at = NOW(), deleted_by_user_id = $2, updated_by_user_id = $2, updated_by_device_id = $3, updated_at = NOW(), version = version + 1
       WHERE id = $1 AND created_by_user_id = $2 AND deleted_at IS NULL
       RETURNING *`,
      [id, userId, deviceId ?? null],
    );
    if (!res.rows[0]) return null;
    const detailRes = await client.query<PermitListRow>(
      `${DETAIL_SELECT} WHERE p.id = $1 AND p.created_by_user_id = $2`,
      [id, userId],
    );
    const row = detailRes.rows[0];
    if (!row) return null;
    const items = await getPermitItems(client, id);
    const detail = { ...row, items };

    await writeAuditLogWithClient(client, {
      userId,
      deviceId: deviceId ?? null,
      action: "permit.deleted",
      entityType: "disbursement_permit",
      entityId: id,
      metadata: { before: permitSnapshot(before), after: { deletedAt: detail.deleted_at, version: detail.version } },
    });

    return detail;
  });
  if (detail) invalidatePermitTextValues(userId);
  return detail;
}

export async function getPermitByIdRaw(id: string): Promise<PermitRow | null> {
  const res = await query<PermitRow>(`SELECT * FROM disbursement_permits WHERE id = $1 LIMIT 1`, [id]);
  return res.rows[0] ?? null;
}

export interface ItemBalanceRow {
  center_id: string;
  center_code: string;
  center_name: string;
  item_code: string;
  item_name: string;
  quantity: number;
  unit_id: string | null;
  unit_text: string | null;
}

export async function getItemBalance(itemCode: string, centerCode: string): Promise<ItemBalanceRow | null> {
  const res = await query<ItemBalanceRow>(`
    SELECT ib.center_id, ic.center_code, ic.name AS center_name,
           ib.item_code, ib.item_name, ib.quantity, ib.unit_id, ib.unit_text
    FROM item_balances ib
    JOIN inventory_centers ic ON ic.id = ib.center_id
    WHERE ib.item_code = $1 AND ic.center_code = $2 AND ic.deleted_at IS NULL
    LIMIT 1
  `, [itemCode, centerCode]);
  return res.rows[0] ?? null;
}

export async function getItemBalancesAllCenters(itemCode: string): Promise<ItemBalanceRow[]> {
  const res = await query<ItemBalanceRow>(`
    SELECT ib.center_id, ic.center_code, ic.name AS center_name,
           ib.item_code, ib.item_name, ib.quantity, ib.unit_id, ib.unit_text
    FROM item_balances ib
    JOIN inventory_centers ic ON ic.id = ib.center_id
    WHERE ib.item_code = $1 AND ic.deleted_at IS NULL
    ORDER BY ic.center_code
  `, [itemCode]);
  return res.rows;
}

async function updateInventoryBalances(
  client: PoolClient,
  items: CreatePermitInput["items"],
  userId: string,
): Promise<void> {
  const mmsCenter = await client.query<{ id: string }>(
    `SELECT id FROM inventory_centers WHERE center_code = 'MMS' AND deleted_at IS NULL LIMIT 1`,
  );
  const efmsCenter = await client.query<{ id: string }>(
    `SELECT id FROM inventory_centers WHERE center_code = 'EFMS' AND deleted_at IS NULL LIMIT 1`,
  );
  if (mmsCenter.rows.length === 0 || efmsCenter.rows.length === 0) return;

  const mmsId = mmsCenter.rows[0]!.id;
  const efmsId = efmsCenter.rows[0]!.id;

  for (const item of items) {
    if (!item.itemCode || item.quantity == null) continue;

    // Upsert MMS balance (subtract quantity disbursed from main center)
    await client.query(
      `INSERT INTO item_balances (center_id, item_code, item_name, quantity, unit_id, unit_text, last_updated_at, updated_by_user_id)
       VALUES ($1, $2, $3, -$4, $5, $6, NOW(), $7)
       ON CONFLICT (center_id, item_code)
       DO UPDATE SET quantity = item_balances.quantity - $4,
                      last_updated_at = NOW(),
                      updated_by_user_id = $7`,
      [mmsId, item.itemCode, item.itemName, item.quantity, item.unitId ?? null, item.unitText ?? null, userId],
    );

    // Upsert EFMS balance (add quantity to project center)
    await client.query(
      `INSERT INTO item_balances (center_id, item_code, item_name, quantity, unit_id, unit_text, last_updated_at, updated_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7)
       ON CONFLICT (center_id, item_code)
       DO UPDATE SET quantity = item_balances.quantity + $4,
                      last_updated_at = NOW(),
                      updated_by_user_id = $7`,
      [efmsId, item.itemCode, item.itemName, item.quantity, item.unitId ?? null, item.unitText ?? null, userId],
    );
  }
}