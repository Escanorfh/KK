import api from "@/lib/api";

// طلبات صرف المواقع (Site Dispense Requests) من نظام المديرين تتم عبر EFMS Backend:
// التوكن (MANAGERS_API_TOKEN) يبقى على السيرفر ولا يُرسل للمتصفح أبدًا.

export interface ProjectInventoryItem {
  id: string;
  projectId: string;
  itemName: string;
  unit: string;
  initialBalance: number;
  consumed: number;
  remaining: number;
}

export interface DispenseRequestItem {
  id: number;
  request_id: number;
  item_order: number | null;
  item_name: string;
  item_code: string | null;
  unit: string | null;
  quantity: number | null;
  equipment_code_name: string | null;
  current_balance: number | null;
  local_supply: boolean | null;
  external_supply: boolean | null;
  notes: string | null;
}

export interface DispenseRequest {
  id: number;
  order_number: number | null;
  requisition_number: string | null;
  sector: string | null;
  project_id: number | null;
  project_name: string | null;
  requesting_entity: string | null;
  request_date: string | null;
  status: string | null;
  notes: string | null;
  items_count: number | null;
  total_quantity: number | null;
  items_preview: string | null;
  created_by_name: string | null;
  created_at: string | null;
  items?: DispenseRequestItem[] | null;
}

export interface FlatDispenseItem extends DispenseRequestItem {
  order_number: number | null;
  request_date: string | null;
  project_name: string | null;
  sector: string | null;
  requesting_entity: string | null;
  status: string | null;
}

export interface ManagersProjectOption {
  id: number;
  title: string;
  code: string | null;
}

export async function listManagersProjects(): Promise<ManagersProjectOption[]> {
  const { data } = await api.get<ManagersProjectOption[]>("/managers/projects");
  return data ?? [];
}

export async function listDispenseRequests(
  projectId: number
): Promise<{ total: number; requests: DispenseRequest[] }> {
  const { data } = await api.get("/site-dispense-requests", {
    params: { project_id: projectId },
  });
  return { total: data?.total ?? 0, requests: data?.site_dispense_requests ?? [] };
}

export async function listDispenseItems(
  projectId: number
): Promise<{ total: number; items: FlatDispenseItem[] }> {
  const { data } = await api.get("/site-dispense-requests/items", {
    params: { project_id: projectId },
  });
  return { total: data?.total ?? 0, items: data?.items ?? [] };
}

export async function getDispenseRequest(id: number): Promise<DispenseRequest> {
  const { data } = await api.get(`/site-dispense-requests/${id}`);
  return data?.site_dispense_request ?? data;
}
