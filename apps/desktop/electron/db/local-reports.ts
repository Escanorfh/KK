import type { SqliteDb } from "./index";

export interface ReportFilters {
  dateFrom?: string; dateTo?: string; projectId?: string; sectorId?: string; requestingEntityId?: string; creatorId?: string;
}

function buildWhere(userId: string, filters: ReportFilters) {
  const where: string[] = ["p.deleted_at IS NULL", "p.created_by_user_id = ?"];
  const params: any[] = [userId];
  if (filters.dateFrom) { where.push("p.permit_date >= ?"); params.push(filters.dateFrom); }
  if (filters.dateTo) { where.push("p.permit_date <= ?"); params.push(filters.dateTo); }
  if (filters.projectId) { where.push("p.project_id = ?"); params.push(filters.projectId); }
  if (filters.sectorId) { where.push("p.sector_id = ?"); params.push(filters.sectorId); }
  if (filters.requestingEntityId) { where.push("p.requesting_entity_id = ?"); params.push(filters.requestingEntityId); }
  if (filters.creatorId) { where.push("p.created_by_user_id = ?"); params.push(filters.creatorId); }
  return { whereSql: `WHERE ${where.join(" AND ")}`, params };
}

export function getLocalPermitReports(db: SqliteDb, userId: string, filters: ReportFilters) {
  const { whereSql, params } = buildWhere(userId, filters);
  const totalPermits = (db.prepare(`SELECT COUNT(*) as c FROM local_permits p ${whereSql}`).get(...params) as any).c as number;
  const byProject = db.prepare(`SELECT pr.id, pr.name, COUNT(*) as permit_count FROM local_permits p JOIN cached_projects pr ON pr.id=p.project_id ${whereSql} GROUP BY pr.id, pr.name ORDER BY permit_count DESC, pr.name ASC`).all(...params);
  const bySector = db.prepare(`SELECT COALESCE(s.id,'none') as id, COALESCE(s.name,'بدون قطاع') as name, COUNT(*) as permit_count FROM local_permits p LEFT JOIN cached_sectors s ON s.id=p.sector_id ${whereSql} GROUP BY s.id, s.name ORDER BY permit_count DESC, name ASC`).all(...params);
  const byEntity = db.prepare(`SELECT re.id, re.name, COUNT(*) as permit_count FROM local_permits p JOIN cached_requesting_entities re ON re.id=p.requesting_entity_id ${whereSql} GROUP BY re.id, re.name ORDER BY permit_count DESC, re.name ASC`).all(...params);
  const topItems = db.prepare(`SELECT i.item_name, COUNT(*) as occurrence_count FROM local_permit_items i JOIN local_permits p ON p.id=i.permit_id ${whereSql} GROUP BY i.item_name ORDER BY occurrence_count DESC, i.item_name ASC LIMIT 20`).all(...params);
  const qtyByUnit = db.prepare(`SELECT u.id as unit_id, u.name as unit_name, SUM(COALESCE(i.quantity,0)) as total_quantity, COUNT(*) as item_count FROM local_permit_items i JOIN local_permits p ON p.id=i.permit_id JOIN cached_units u ON u.id=i.unit_id ${whereSql} AND i.quantity IS NOT NULL GROUP BY u.id, u.name ORDER BY total_quantity DESC, u.name ASC`).all(...params);
  const daily = db.prepare(`SELECT p.permit_date as period, COUNT(*) as permit_count FROM local_permits p ${whereSql} GROUP BY p.permit_date ORDER BY p.permit_date DESC LIMIT 31`).all(...params).reverse();
  const monthly = db.prepare(`SELECT strftime('%Y-%m', p.permit_date) as period, COUNT(*) as permit_count FROM local_permits p ${whereSql} GROUP BY strftime('%Y-%m', p.permit_date) ORDER BY period DESC LIMIT 24`).all(...params).reverse();
  return {
    filters, totalPermits, byProject, bySector, byRequestingEntity: byEntity, topItemNames: topItems, quantityByUnit: qtyByUnit, dailyCounts: daily, monthlyCounts: monthly,
    notes: [
      "إجماليات الكميات تُحسب فقط للأصناف المرتبطة بوحدة مرجعية موحدة وبها كمية رقمية.",
      "لا يتم دمج الكميات عبر وحدات مختلفة.",
      "هذا التقرير مبني على البيانات المحلية المتاحة وقد يكون غير مكتمل حتى اكتمال المزامنة.",
    ],
    isLocal: true,
  };
}
