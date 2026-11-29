import { app, safeStorage } from "electron";
import fs from "node:fs";
import path from "node:path";

function tokenPath() {
  return path.join(app.getPath("userData"), "secure", "session.bin");
}

export function saveToken(token: string): void {
  const p = tokenPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  if (safeStorage.isEncryptionAvailable()) {
    const buf = safeStorage.encryptString(token);
    fs.writeFileSync(p, buf);
    return;
  }
  // Fallback: store as base64 with restrictive note; not ideal but better than plaintext in sqlite
  fs.writeFileSync(p, Buffer.from(token, "utf8").toString("base64"), { encoding: "utf8", mode: 0o600 });
}

export function loadToken(): string | null {
  const p = tokenPath();
  if (!fs.existsSync(p)) return null;
  try {
    const raw = fs.readFileSync(p);
    if (safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(raw);
    }
    return Buffer.from(raw.toString("utf8"), "base64").toString("utf8");
  } catch {
    return null;
  }
}

export function clearToken(): void {
  const p = tokenPath();
  if (fs.existsSync(p)) fs.unlinkSync(p);
}