export type UUID = string;

export type SyncStatus =
  | "local_pending"
  | "sync_in_progress"
  | "synced"
  | "sync_failed"
  | "conflict_detected";

export type AuditAction =
  | "permit.created"
  | "permit.updated"
  | "permit.deleted"
  | "permit.restored"
  | "sync.completed"
  | "sync.failed";

export interface AuditMetadata {
  userId: UUID;
  deviceId: UUID;
  timestamp: string;
}
