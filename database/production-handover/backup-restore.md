# SARF PostgreSQL backup and restore procedure

The central PostgreSQL database is the source of truth. Backups must never be tested by overwriting production data.

## Recommendation

| Topic | Guidance |
| --- | --- |
| Frequency | Daily logical dump at minimum. For a busy deployment, add continuous WAL archiving plus a daily base backup. |
| Format | Custom-format `pg_dump -Fc` (compressed, supports selective `pg_restore`). |
| Retention | At least 7 daily and 4 weekly dumps, plus the WAL needed for the chosen recovery window. Adjust to organizational policy. |
| Secure storage | Store dumps encrypted, access-controlled and off the database host. Never commit dumps or connection strings to Git. |
| Integrity | Record size and SHA-256 for every dump. Verify the checksum before any restore attempt. |

## Backup command

Run from a trusted environment with a read role that can dump the schema and data:

```bash
pg_dump -h <host> -p <port> -U <user> -d <database> -Fc --no-owner --no-privileges -f sarf-YYYY-MM-DD.fc
Get-FileHash sarf-YYYY-MM-DD.fc -Algorithm SHA256
```

`--no-owner --no-privileges` keeps the dump portable to a differently named role. Do not include production data in any repository, test fixture or documentation.

## Restore drill (isolated only)

The drill below was executed locally on PostgreSQL 18.3 with a seeded temporary database; both temporary databases were dropped afterwards.

1. Create a **new, empty** temporary database on an isolated PostgreSQL instance. Never target the live database.
2. Verify the dump checksum.
3. Restore:
   ```bash
   pg_restore -h <host> -p <port> -U <user> -d <temporary_db> --no-owner --no-privileges --exit-on-error sarf-YYYY-MM-DD.fc
   ```
4. Re-run the migration runner against the restored database; expect `0 applied / 5 skipped` when the dump already contains all migrations:
   ```bash
   npm run db:migrate -w @disbursement/api
   ```
5. Run `verification.sql` and compare row counts and per-table digests with the source database. Confirm 28 foreign keys with 0 orphan rows.
6. Confirm the configured `DATABASE_URL` still points to the live database. Only after approval may a restored database be considered for cutover.
7. Drop the temporary databases used for the drill.

## Integrity verification notes

- Checksum before and after restore must be identical.
- Compare counts for users, devices, sessions, permits, items, reference data, sync checkpoints, idempotency records, import history, audit history and `schema_migrations`.
- Confirm soft-delete tombstones, `sync_seq` values and idempotency records survived the restore.

## Limitations

- Only the **logical** dump/restore path has been verified. WAL archiving, point-in-time recovery and production cutover remain **untested**.
- A successful dump or drill does not mean the Wasmer database is provisioned or reachable from Vercel.
- Restore into a database with an older application version is not supported; restore into the same or newer schema and let additive migrations handle the rest.
