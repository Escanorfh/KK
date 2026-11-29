import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

export type SqliteDb = Database.Database;

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "001_init_offline",
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS local_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- Cached user metadata only (no passwords, no raw auth tokens)
      CREATE TABLE IF NOT EXISTS cached_users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        display_name TEXT NOT NULL,
        role TEXT NOT NULL,
        status TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- Cached session metadata (no raw token). Token stored in OS secure storage.
      CREATE TABLE IF NOT EXISTS cached_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        device_id TEXT,
        expires_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS device_metadata (
        device_uuid TEXT PRIMARY KEY,
        device_db_id TEXT,
        user_id TEXT,
        device_name TEXT,
        platform TEXT,
        app_version TEXT,
        registered_at TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS cached_projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        deleted_at TEXT,
        sync_seq INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS cached_sectors (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        deleted_at TEXT,
        sync_seq INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS cached_requesting_entities (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        deleted_at TEXT,
        sync_seq INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS cached_units (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        deleted_at TEXT,
        sync_seq INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- Local permits: UUID is primary identity. sync_state tracks local/server status.
      CREATE TABLE IF NOT EXISTS local_permits (
        id TEXT PRIMARY KEY,
        permit_number TEXT NOT NULL,
        permit_date TEXT NOT NULL,
        project_id TEXT NOT NULL,
        sector_id TEXT,
        requesting_entity_id TEXT NOT NULL,
        notes TEXT,
        created_by_user_id TEXT NOT NULL,
        updated_by_user_id TEXT NOT NULL,
        created_by_device_id TEXT,
        updated_by_device_id TEXT,
        -- server version this local record is based on; NULL for never-synced local create
        base_server_version INTEGER,
        -- latest known server version after sync
        server_version INTEGER,
        local_version INTEGER NOT NULL DEFAULT 1,
        deleted_at TEXT,
        deleted_by_user_id TEXT,
        sync_state TEXT NOT NULL DEFAULT 'pending_create'
          CHECK (sync_state IN ('pending_create','pending_update','pending_delete','synced','conflict','failed')),
        last_sync_error TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_local_permits_sync_state ON local_permits(sync_state);
      CREATE INDEX IF NOT EXISTS idx_local_permits_updated_at ON local_permits(updated_at);
      CREATE INDEX IF NOT EXISTS idx_local_permits_permit_number ON local_permits(permit_number);

      CREATE TABLE IF NOT EXISTS local_permit_items (
        id TEXT PRIMARY KEY,
        permit_id TEXT NOT NULL REFERENCES local_permits(id) ON DELETE CASCADE,
        line_number INTEGER NOT NULL,
        item_name TEXT NOT NULL,
        quantity REAL,
        unit_id TEXT,
        unit_text TEXT,
        notes TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_local_permit_items_permit ON local_permit_items(permit_id);

      CREATE TABLE IF NOT EXISTS outbox_operations (
        id TEXT PRIMARY KEY,
        idempotency_key TEXT NOT NULL UNIQUE,
        device_uuid TEXT NOT NULL,
        user_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        operation_type TEXT NOT NULL CHECK (operation_type IN ('create','update','delete')),
        payload_json TEXT NOT NULL,
        base_server_version INTEGER,
        local_seq INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        retry_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending','processing','synced','conflict','failed')),
        last_error TEXT,
        last_attempt_at TEXT,
        synced_at TEXT,
        server_result_json TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_outbox_status_seq ON outbox_operations(status, local_seq);
      CREATE INDEX IF NOT EXISTS idx_outbox_entity ON outbox_operations(entity_type, entity_id);
      CREATE INDEX IF NOT EXISTS idx_outbox_user ON outbox_operations(user_id);

      CREATE TABLE IF NOT EXISTS sync_metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS local_conflicts (
        id TEXT PRIMARY KEY,
        outbox_operation_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        local_payload_json TEXT NOT NULL,
        server_payload_json TEXT,
        base_server_version INTEGER,
        server_version INTEGER,
        reason TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved_keep_server','resolved_apply_local')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        resolved_at TEXT,
        resolution_note TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_conflicts_status ON local_conflicts(status, created_at);
      CREATE INDEX IF NOT EXISTS idx_conflicts_entity ON local_conflicts(entity_type, entity_id);
    `,
  },
];

export function openDatabase(dbPath: string): SqliteDb {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("synchronous = NORMAL");
  db.pragma("busy_timeout = 5000");
  migrateDatabase(db);
  return db;
}

export function migrateDatabase(db: SqliteDb): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  const applied = new Set(
    db.prepare("SELECT version FROM schema_migrations ORDER BY version ASC").all().map((r: any) => Number(r.version)),
  );

  const apply = db.transaction((m: Migration) => {
    db.exec(m.sql);
    db.prepare("INSERT INTO schema_migrations (version, name) VALUES (?, ?)").run(m.version, m.name);
  });

  for (const m of MIGRATIONS) {
    if (applied.has(m.version)) continue;
    apply(m);
  }
}

export function getMeta(db: SqliteDb, key: string): string | null {
  const row = db.prepare("SELECT value FROM local_meta WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setMeta(db: SqliteDb, key: string, value: string): void {
  db.prepare(
    `INSERT INTO local_meta (key, value, updated_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')`,
  ).run(key, value);
}

export function getSyncMeta(db: SqliteDb, key: string): string | null {
  const row = db.prepare("SELECT value FROM sync_metadata WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setSyncMeta(db: SqliteDb, key: string, value: string): void {
  db.prepare(
    `INSERT INTO sync_metadata (key, value, updated_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')`,
  ).run(key, value);
}

export function closeDatabase(db: SqliteDb): void {
  db.close();
}