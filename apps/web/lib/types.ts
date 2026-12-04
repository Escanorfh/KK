export interface User {
  id: string;
  username: string;
  display_name: string;
  status: string;
  password_change_required?: boolean;
}
export interface SessionInfo { id: string; expiresAt: string; }
export interface AuthResponse { user: User; session: SessionInfo; device: any | null; }

export interface ReferenceData {
  id: string; name: string; is_active: boolean; is_default?: boolean;
  created_at: string; updated_at: string; deleted_at: string | null;
}

export interface PermitItem {
  id?: string;
  item_name: string;
  item_code?: string | null;
  equipment_code?: string | null;
  quantity: number | null;
  unit_id: string | null;
  unit_text: string | null;
  notes: string | null;
  line_number?: number;
}

export interface Permit {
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
  version: number;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  project_name: string;
  sector_name: string | null;
  requesting_entity_name: string;
  creator_display_name: string;
  item_count: number;
  items: PermitItem[];
  sync_state?: string | null;
  last_sync_error?: string | null;
}

export interface AuditLog {
  id: string; user_id: string | null; device_id: string | null; action: string;
  entity_type: string; entity_id: string | null; metadata: any; created_at: string;
  user_display_name?: string | null;
}