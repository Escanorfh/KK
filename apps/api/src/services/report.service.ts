import { query } from "@disbursement/database";

export interface ReportFilters {
  dateFrom?: string;
  dateTo?: string;
  projectId?: string;
  projectText?: string;
  sectorId?: string;
  requestingEntityId?: string;
  sectorText?: string;
  requestingEntityText?: string;
  creatorId?: string;
}

function buildWhere(filters: ReportFilters, userId: string) {
  const where: string[] = ["p.deleted_at IS NULL"];
  const params: unknown[] = [userId];
  where.push(`p.created_by_user_id = $1`);
  if (filters.dateFrom) { params.push(filters.dateFrom); where.push(`p.permit_date >= $${params.length}`); }
  if (filters.dateTo) { params.push(filters.dateTo); where.push(`p.permit_date <= $${params.length}`); }
  if (filters.projectId) { params.push(filters.projectId); where.push(`p.project_id = $${params.length}`); }
  if (filters.projectText) { params.push(`%${filters.projectText}%`); where.push(`COALESCE(p.project_text, (SELECT pr.name FROM projects pr WHERE pr.id = p.project_id)) ILIKE $${params.length}`); }
  if (filters.sectorId) { params.push(filters.sectorId); where.push(`p.sector_id = $${params.length}`); }
  if (filters.requestingEntityId) { params.push(filters.requestingEntityId); where.push(`p.requesting_entity_id = $${params.length}`); }
  if (filters.sectorText) {
    params.push(`%${filters.sectorText}%`);
    where.push(`COALESCE(p.sector_text, (SELECT s.name FROM sectors s WHERE s.id = p.sector_id)) ILIKE $${params.length}`);
  }
  if (filters.requestingEntityText) {
    params.push(`%${filters.requestingEntityText}%`);
    where.push(`COALESCE(p.requesting_entity_text, (SELECT re.name FROM requesting_entities re WHERE re.id = p.requesting_entity_id)) ILIKE $${params.length}`);
  }
  if (filters.creatorId) { params.push(filters.creatorId); where.push(`p.created_by_user_id = $${params.length}`); }
  return { whereSql: `WHERE ${where.join(" AND ")}`, params };
}

export async function getPermitReports(filters: ReportFilters, userId: string) {
  const { whereSql, params } = buildWhere(filters, userId);

  const totalRes = await query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM disbursement_permits p ${whereSql}`, params
  );

  const byProject = await query<any>(
    `SELECT COALESCE(p.project_text, pr.name) AS id,
            COALESCE(p.project_text, pr.name) AS name,
            COUNT(*)::int AS permit_count
     FROM disbursement_permits p
     LEFT JOIN projects pr ON pr.id = p.project_id
     ${whereSql}
     GROUP BY COALESCE(p.project_text, pr.name)
     ORDER BY permit_count DESC, name ASC`,
    params
  );

  const bySector = await query<any>(
    `SELECT COALESCE(p.sector_text, s.name, 'بدون قطاع') AS id,
            COALESCE(p.sector_text, s.name, 'بدون قطاع') AS name,
            COUNT(*)::int AS permit_count
     FROM disbursement_permits p
     LEFT JOIN sectors s ON s.id = p.sector_id
     ${whereSql}
     GROUP BY COALESCE(p.sector_text, s.name, 'بدون قطاع')
     ORDER BY permit_count DESC, name ASC`,
    params
  );

  const byEntity = await query<any>(
    `SELECT COALESCE(p.requesting_entity_text, re.name, 'غير محدد') AS id,
            COALESCE(p.requesting_entity_text, re.name, 'غير محدد') AS name,
            COUNT(*)::int AS permit_count
     FROM disbursement_permits p
     LEFT JOIN requesting_entities re ON re.id = p.requesting_entity_id
     ${whereSql}
     GROUP BY COALESCE(p.requesting_entity_text, re.name, 'غير محدد')
     ORDER BY permit_count DESC, name ASC`,
    params
  );

  const topItems = await query<any>(
    `SELECT i.item_name, COUNT(*)::int AS occurrence_count
     FROM disbursement_items i
     JOIN disbursement_permits p ON p.id = i.permit_id
     ${whereSql}
     GROUP BY i.item_name
     ORDER BY occurrence_count DESC, i.item_name ASC
     LIMIT 20`,
    params
  );

  // Aggregate quantities by the unit text the user entered, falling back to the
  // legacy reference name for older rows.
  const qtyByUnit = await query<any>(
    `SELECT COALESCE(i.unit_text, u.name) AS unit_id,
            COALESCE(i.unit_text, u.name) AS unit_name,
            SUM(COALESCE(i.quantity,0))::float AS total_quantity,
            COUNT(*)::int AS item_count
     FROM disbursement_items i
     JOIN disbursement_permits p ON p.id = i.permit_id
     LEFT JOIN units u ON u.id = i.unit_id
     ${whereSql} AND i.quantity IS NOT NULL AND COALESCE(i.unit_text, u.name) IS NOT NULL
     GROUP BY COALESCE(i.unit_text, u.name)
     ORDER BY total_quantity DESC, unit_name ASC`,
    params
  );

  const daily = await query<any>(
    `SELECT p.permit_date::text AS period, COUNT(*)::int AS permit_count
     FROM disbursement_permits p
     ${whereSql}
     GROUP BY p.permit_date
     ORDER BY p.permit_date DESC
     LIMIT 31`,
    params
  );

  const monthly = await query<any>(
    `SELECT to_char(date_trunc('month', p.permit_date), 'YYYY-MM') AS period, COUNT(*)::int AS permit_count
     FROM disbursement_permits p
     ${whereSql}
     GROUP BY date_trunc('month', p.permit_date)
     ORDER BY date_trunc('month', p.permit_date) DESC
     LIMIT 24`,
    params
  );

  return {
    filters,
    totalPermits: Number(totalRes.rows[0]?.count ?? 0),
    byProject: byProject.rows,
    bySector: bySector.rows,
    byRequestingEntity: byEntity.rows,
    topItemNames: topItems.rows,
    quantityByUnit: qtyByUnit.rows,
    dailyCounts: daily.rows.reverse(),
    monthlyCounts: monthly.rows.reverse(),
    notes: [
      "إجماليات الكميات تُحسب بشكلها النصي المستخدم للأصناف (الوحدة) وبها كمية رقمية.",
      "لا يتم دمج الكميات عبر وحدات مختلفة.",
    ],
  };
}
