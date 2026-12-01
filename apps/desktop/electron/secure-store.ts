import { app, safeStorage } from "electron";
import fs from "node:fs";
import path from "node:path";

function tokenPath() {
  return path.join(app.getPath("userData"), "secure", "session.bin");
}

export function saveToken(token: string): boolean {
  if (!safeStorage.isEncryptionAvailable()) {
    // Fail closed: never persist a reversible bearer token on disk.
    return false;
  }
  const p = tokenPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const buf = safeStorage.encryptString(token);
  fs.writeFileSync(p, buf, { mode: 0o600 });
  return true;
}

export function loadToken(): string | null {
  const p = tokenPath();
  if (!fs.existsSync(p)) return null;
  if (!safeStorage.isEncryptionAvailable()) {
    // Cannot safely decrypt or verify legacy fallback files; fail closed.
    return null;
  }
  try {
    const raw = fs.readFileSync(p);
    return safeStorage.decryptString(raw);
  } catch {
    return null;
  }
}

export function clearToken(): void {
  const p = tokenPath();
  if (fs.existsSync(p)) fs.unlinkSync(p);
}