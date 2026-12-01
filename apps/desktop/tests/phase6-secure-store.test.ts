import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpRoot = path.join(process.env.TEMP || os.tmpdir(), "sarf-secure-store-test-" + process.pid);

vi.mock("electron", () => {
  return {
    app: {
      getPath: (name: string) => {
        if (name === "userData") return tmpRoot;
        return tmpRoot;
      },
    },
    safeStorage: {
      isEncryptionAvailable: vi.fn(() => false),
      // Opaque stand-in for a real OS-encrypted blob; never embed the plaintext.
      encryptString: vi.fn((_s: string) => Buffer.from("opaque-encrypted-blob", "utf8")),
      decryptString: vi.fn((_b: Buffer) => "secret-token"),
    },
  };
});

import { saveToken, loadToken, clearToken } from "../electron/secure-store";
import { safeStorage } from "electron";

function tokenPath() {
  return path.join(tmpRoot, "secure", "session.bin");
}

describe("Phase 6 - secure-store fail closed", () => {
  beforeEach(() => {
    fs.mkdirSync(tmpRoot, { recursive: true });
    try { fs.unlinkSync(tokenPath()); } catch {}
    vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(false);
  });

  afterEach(() => {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  });

  it("does not persist token when safeStorage is unavailable", () => {
    const ok = saveToken("Bearer super-secret-token");
    expect(ok).toBe(false);
    expect(fs.existsSync(tokenPath())).toBe(false);
  });

  it("loadToken returns null when safeStorage unavailable (fail closed, no base64 fallback)", () => {
    // simulate a legacy/base64 file that should never be decoded
    fs.mkdirSync(path.dirname(tokenPath()), { recursive: true });
    fs.writeFileSync(tokenPath(), Buffer.from("super-secret-token", "utf8").toString("base64"), "utf8");
    expect(loadToken()).toBeNull();
  });

  it("saves and loads token only when safeStorage is available", () => {
    vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true);
    const ok = saveToken("secret-token");
    expect(ok).toBe(true);
    expect(fs.existsSync(tokenPath())).toBe(true);
    const raw = fs.readFileSync(tokenPath(), "utf8");
    expect(raw).not.toContain("secret-token");
    expect(raw).not.toBe(Buffer.from("secret-token", "utf8").toString("base64"));
    expect(loadToken()).toBe("secret-token");
  });
});
