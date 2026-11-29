import "dotenv/config";
import { closePool } from "@disbursement/database";
import { bootstrapAdmin } from "../services/bootstrap";

async function main() {
  const result = await bootstrapAdmin(process.env);
  if (result.created) {
    console.log(`Bootstrap admin created: ${result.user?.username} (${result.user?.id})`);
  } else {
    console.log(`Bootstrap skipped: ${result.reason ?? "already exists"}`);
  }
  await closePool();
}

main().catch(async (err) => {
  console.error("Bootstrap failed", err);
  await closePool().catch(() => undefined);
  process.exit(1);
});