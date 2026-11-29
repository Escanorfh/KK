import { query } from "@disbursement/database";

export interface DeviceRow {
  id: string;
  device_uuid: string;
  user_id: string;
  device_name: string;
  platform: string;
  app_version: string;
  status: "active" | "disabled";
  last_seen_at: string;
  created_at: string;
  updated_at: string;
}

export async function upsertDevice(input: {
  deviceUuid: string;
  userId: string;
  deviceName: string;
  platform: string;
  appVersion: string;
}): Promise<DeviceRow> {
  const result = await query<DeviceRow>(
    `INSERT INTO devices (device_uuid, user_id, device_name, platform, app_version, status, last_seen_at)
     VALUES ($1, $2, $3, $4, $5, 'active', NOW())
     ON CONFLICT (device_uuid) DO UPDATE SET
       user_id = EXCLUDED.user_id,
       device_name = EXCLUDED.device_name,
       platform = EXCLUDED.platform,
       app_version = EXCLUDED.app_version,
       status = 'active',
       last_seen_at = NOW(),
       updated_at = NOW()
     RETURNING id, device_uuid, user_id, device_name, platform, app_version, status, last_seen_at, created_at, updated_at`,
    [input.deviceUuid, input.userId, input.deviceName, input.platform, input.appVersion],
  );
  const row = result.rows[0];
  if (!row) throw new Error("Failed to register device");
  return row;
}

export async function findDeviceByUuid(deviceUuid: string): Promise<DeviceRow | null> {
  const result = await query<DeviceRow>(
    `SELECT id, device_uuid, user_id, device_name, platform, app_version, status, last_seen_at, created_at, updated_at
     FROM devices WHERE device_uuid = $1 LIMIT 1`,
    [deviceUuid],
  );
  return result.rows[0] ?? null;
}

export async function findDeviceByUuidForUser(deviceUuid: string, userId: string): Promise<DeviceRow | null> {
  const result = await query<DeviceRow>(
    `SELECT id, device_uuid, user_id, device_name, platform, app_version, status, last_seen_at, created_at, updated_at
     FROM devices WHERE device_uuid = $1 AND user_id = $2 LIMIT 1`,
    [deviceUuid, userId],
  );
  return result.rows[0] ?? null;
}

export async function touchDevice(deviceId: string): Promise<void> {
  await query(`UPDATE devices SET last_seen_at = NOW(), updated_at = NOW() WHERE id = $1`, [deviceId]);
}