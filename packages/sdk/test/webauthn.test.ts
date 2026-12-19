import { Buffer } from "buffer";
import { describe, expect, it } from "vitest";
import {
  P256_CURVE_ORDER,
  P256_HALF_ORDER,
  base64UrlDecode,
  base64UrlEncode,
  derSignatureToCompactLowS,
  derivePasskeySalt,
  extractP256UncompressedPublicKey,
  parseAuthenticatorDataFlags,
} from "../src/index.js";

describe("base64UrlEncode & base64UrlDecode", () => {
  it("handles empty, 1-byte, 2-byte, and 3-byte inputs without padding", () => {
    for (const raw of [
      Buffer.alloc(0),
      Buffer.from([0xff]),
      Buffer.from([0xfb, 0xef]),
      Buffer.from([0x3e, 0x3f, 0xff]),
    ]) {
      const encoded = base64UrlEncode(raw);
      expect(encoded).not.toMatch(/[+/=]/);
      expect(base64UrlDecode(encoded).equals(raw)).toBe(true);
    }
  });
});

describe("extractP256UncompressedPublicKey", () => {
  it("accepts 65-byte SEC1, 64-byte raw XY, SPKI DER, and COSE_Key CBOR", () => {
    const xy = Buffer.alloc(64, 0x42);
    const sec1 = Buffer.concat([Buffer.from([0x04]), xy]);

    expect(extractP256UncompressedPublicKey(sec1).equals(sec1)).toBe(true);
    expect(extractP256UncompressedPublicKey(xy).equals(sec1)).toBe(true);

    const spkiHeader = Buffer.from("3059301306072a8648ce3d020106082a8648ce3d03010703420004", "hex");
    const spki = Buffer.concat([spkiHeader, xy]);
    expect(extractP256UncompressedPublicKey(spki).equals(sec1)).toBe(true);

    // COSE_Key CBOR: map containing -2: bstr(32) X and -3: bstr(32) Y
    const x = Buffer.alloc(32, 0x11);
    const y = Buffer.alloc(32, 0x22);
    const cose = Buffer.concat([
      Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01]),
      Buffer.from([0x21, 0x58, 0x20]),
      x,
      Buffer.from([0x22, 0x58, 0x20]),
      y,
    ]);
    const extracted = extractP256UncompressedPublicKey(cose);
    expect(extracted.equals(Buffer.concat([Buffer.from([0x04]), x, y]))).toBe(true);
  });

  it("throws when key format is unrecognized or incomplete", () => {
    expect(() => extractP256UncompressedPublicKey(Buffer.alloc(10))).toThrow(
      /Unable to extract 65-byte uncompressed P-256 public key/,
    );

    // 65 bytes not starting with 0x04
    const badSec1 = Buffer.alloc(65, 0x02);
    expect(() => extractP256UncompressedPublicKey(badSec1)).toThrow(
      /Unable to extract 65-byte uncompressed P-256 public key/,
    );

    // COSE_Key missing -3 coordinate
    const partialCose = Buffer.concat([
      Buffer.from([0x21, 0x58, 0x20]),
      Buffer.alloc(32, 0xaa),
      Buffer.alloc(10),
    ]);
    expect(() => extractP256UncompressedPublicKey(partialCose)).toThrow(
      /Unable to extract 65-byte uncompressed P-256 public key/,
    );
  });
});

describe("derSignatureToCompactLowS", () => {
  it("normalizes 64-byte raw r||s with high-S and preserves low-S", () => {
    const r = Buffer.alloc(32, 0x11);
    const highS = P256_HALF_ORDER + 12345n;
    const lowS = P256_CURVE_ORDER - highS;
    const rawHigh = Buffer.concat([r, Buffer.from(highS.toString(16).padStart(64, "0"), "hex")]);

    const normalized = derSignatureToCompactLowS(rawHigh);
    expect(normalized.subarray(0, 32).equals(r)).toBe(true);
    expect(BigInt("0x" + normalized.subarray(32, 64).toString("hex"))).toBe(lowS);

    // Already low-S stays unchanged
    expect(derSignatureToCompactLowS(normalized).equals(normalized)).toBe(true);
  });

  it("parses ASN.1 DER with long-form sequence length and 31-byte scalars", () => {
    const r31 = Buffer.alloc(31, 0x05);
    const s31 = Buffer.alloc(31, 0x07);
    const body = Buffer.concat([
      Buffer.from([0x02, r31.length]),
      r31,
      Buffer.from([0x02, s31.length]),
      s31,
    ]);
    const der = Buffer.concat([Buffer.from([0x30, 0x81, body.length]), body]);

    const compact = derSignatureToCompactLowS(der);
    expect(compact.length).toBe(64);
    expect(compact[0]).toBe(0x00);
    expect(compact[32]).toBe(0x00);
  });

  it("rejects malformed DER signatures and out-of-range scalars", () => {
    expect(() => derSignatureToCompactLowS(Buffer.from([0x30, 0x02]))).toThrow(
      /Invalid ASN.1 DER ECDSA signature header/,
    );
    expect(() => derSignatureToCompactLowS(Buffer.from([0x31, 0x06, 0, 0, 0, 0, 0, 0]))).toThrow(
      /Invalid ASN.1 DER ECDSA signature header/,
    );
    expect(() =>
      derSignatureToCompactLowS(Buffer.from([0x30, 0x82, 0x00, 0x06, 0, 0, 0, 0])),
    ).toThrow(/Invalid ASN.1 DER sequence length/);
    expect(() =>
      derSignatureToCompactLowS(Buffer.from([0x30, 0x20, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01])),
    ).toThrow(/ASN.1 DER signature truncated/);
    expect(() =>
      derSignatureToCompactLowS(Buffer.from([0x30, 0x06, 0x03, 0x01, 0x01, 0x02, 0x01, 0x01])),
    ).toThrow(/Expected ASN.1 INTEGER tag for r/);
    expect(() =>
      derSignatureToCompactLowS(Buffer.from([0x30, 0x06, 0x02, 0x01, 0x01, 0x03, 0x01, 0x01])),
    ).toThrow(/Expected ASN.1 INTEGER tag for s/);

    // Scalar 0 is out of P-256 curve order range
    expect(() => derSignatureToCompactLowS(Buffer.alloc(64, 0x00))).toThrow(
      /ECDSA scalar out of P-256 curve order range/,
    );
  });
});

describe("derivePasskeySalt & parseAuthenticatorDataFlags", () => {
  it("derives identical 32-byte salts for string and Uint8Array inputs", () => {
    const fromStr = derivePasskeySalt("cred-abc");
    const fromBytes = derivePasskeySalt(Buffer.from("cred-abc", "utf8"));
    expect(fromStr.length).toBe(32);
    expect(fromStr.equals(fromBytes)).toBe(true);
    expect(fromStr.equals(derivePasskeySalt("cred-def"))).toBe(false);
  });

  it("parses all WebAuthn authenticatorData flag bits and rejects short buffers", () => {
    expect(() => parseAuthenticatorDataFlags(new Uint8Array(36))).toThrow(
      /Invalid WebAuthn authenticatorData length/,
    );

    const makeAuthData = (flags: number) => {
      const buf = new Uint8Array(37);
      buf[32] = flags;
      return buf;
    };

    expect(parseAuthenticatorDataFlags(makeAuthData(0x00))).toEqual({
      up: false,
      uv: false,
      be: false,
      bs: false,
      at: false,
      ed: false,
      raw: 0x00,
    });

    expect(parseAuthenticatorDataFlags(makeAuthData(0xff))).toEqual({
      up: true,
      uv: true,
      be: true,
      bs: true,
      at: true,
      ed: true,
      raw: 0xff,
    });

    expect(parseAuthenticatorDataFlags(makeAuthData(0x05))).toEqual({
      up: true,
      uv: true,
      be: false,
      bs: false,
      at: false,
      ed: false,
      raw: 0x05,
    });
  });
});
