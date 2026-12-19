import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as clientMod from "../src/client.js";
import * as contractsMod from "../src/contracts.js";
import * as errorsMod from "../src/errors.js";
import * as ingestionMod from "../src/ingestion.js";
import * as merkleMod from "../src/merkle.js";
import * as qrSvgMod from "../src/qr-svg.js";
import * as qrMod from "../src/qr.js";
import * as webauthnMod from "../src/webauthn.js";

describe("@veritag/sdk subpath exports & tree-shaking metadata", () => {
  it("declares sideEffects: false and all granular subpath exports in package.json", () => {
    const pkgPath = resolve(import.meta.dirname, "../package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
      sideEffects?: boolean;
      exports?: Record<string, { types?: string; import?: string; default?: string }>;
    };

    expect(pkg.sideEffects).toBe(false);

    const expectedSubpaths = [
      ".",
      "./client",
      "./contracts",
      "./errors",
      "./ingestion",
      "./merkle",
      "./qr",
      "./qr-svg",
      "./webauthn",
    ];
    for (const subpath of expectedSubpaths) {
      const entry = pkg.exports?.[subpath];
      expect(entry).toBeDefined();
      expect(entry?.types).toMatch(/^\.\/dist\/.+\.d\.ts$/);
      expect(entry?.import).toMatch(/^\.\/dist\/.+\.js$/);
    }
  });

  it("exposes expected runtime symbols from each subpath module", () => {
    expect(typeof clientMod.VeritagClient).toBe("function");
    expect(typeof contractsMod.RegistryContract.Client).toBe("function");
    expect(typeof errorsMod.VeritagError).toBe("function");
    expect(typeof ingestionMod.parseBatchIngestion).toBe("function");
    expect(typeof merkleMod.MerkleTree).toBe("function");
    expect(typeof qrMod.buildVerifyUrl).toBe("function");
    expect(typeof qrSvgMod.encodeQrMatrix).toBe("function");
    expect(typeof webauthnMod.derivePasskeySalt).toBe("function");
  });
});
