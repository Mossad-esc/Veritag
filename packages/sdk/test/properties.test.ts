import { Buffer } from "buffer";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  MerkleTree,
  P256_CURVE_ORDER,
  P256_HALF_ORDER,
  base64UrlDecode,
  base64UrlEncode,
  buildVerifyUrl,
  derSignatureToCompactLowS,
  encodeQrMatrix,
  parseVerifyUri,
  verifyMerkleProof,
} from "../src/index.js";

function encodeDerInteger(value: bigint): Buffer {
  let hex = value.toString(16);
  if (hex.length % 2 !== 0) hex = "0" + hex;
  let bytes = Buffer.from(hex, "hex");
  if ((bytes[0] ?? 0) & 0x80) {
    bytes = Buffer.concat([Buffer.from([0x00]), bytes]);
  }
  return Buffer.concat([Buffer.from([0x02, bytes.length]), bytes]);
}

function encodeDerEcdsaSignature(r: bigint, s: bigint): Buffer {
  const rInt = encodeDerInteger(r);
  const sInt = encodeDerInteger(s);
  const body = Buffer.concat([rInt, sInt]);
  const lenBytes =
    body.length >= 0x80
      ? Buffer.from([0x81, body.length])
      : Buffer.from([body.length]);
  return Buffer.concat([Buffer.from([0x30]), lenBytes, body]);
}

describe("@veritag/sdk property-based tests", () => {
  it("verifies MerkleTree proofs for sizes 1..64 and rejects bit-flips", () => {
    fc.assert(
      fc.property(
        fc.array(fc.uint8Array({ minLength: 32, maxLength: 32 }), {
          minLength: 1,
          maxLength: 64,
        }),
        fc.nat(),
        fc.integer({ min: 0, max: 31 }),
        fc.integer({ min: 0, max: 7 }),
        (leaves, rawIdx, byteIdx, bitIdx) => {
          const tree = new MerkleTree(leaves);
          const idx = rawIdx % leaves.length;
          const leaf = leaves[idx]!;
          const proof = tree.getProof(idx);

          expect(verifyMerkleProof(tree.root, leaf, proof)).toBe(true);

          const flippedLeaf = Buffer.from(leaf);
          flippedLeaf[byteIdx] = (flippedLeaf[byteIdx] ?? 0) ^ (1 << bitIdx);
          expect(verifyMerkleProof(tree.root, flippedLeaf, proof)).toBe(false);

          if (proof.length > 0) {
            const mutatedProof = proof.map((p) => Buffer.from(p));
            const pIdx = rawIdx % mutatedProof.length;
            mutatedProof[pIdx]![byteIdx] =
              (mutatedProof[pIdx]![byteIdx] ?? 0) ^ (1 << bitIdx);
            expect(verifyMerkleProof(tree.root, leaf, mutatedProof)).toBe(false);
          }
        },
      ),
      { numRuns: 50 },
    );
  });

  it("normalizes random P-256 DER (r, s) signatures to 64-byte low-S compact format", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: P256_CURVE_ORDER - 1n }),
        fc.bigInt({ min: 1n, max: P256_CURVE_ORDER - 1n }),
        (r, s) => {
          const der = encodeDerEcdsaSignature(r, s);
          const compact = derSignatureToCompactLowS(der);
          expect(compact.length).toBe(64);

          const rOut = BigInt("0x" + compact.subarray(0, 32).toString("hex"));
          const sOut = BigInt("0x" + compact.subarray(32, 64).toString("hex"));
          const expectedS = s > P256_HALF_ORDER ? P256_CURVE_ORDER - s : s;

          expect(rOut).toBe(r);
          expect(sOut).toBe(expectedS);
          expect(sOut <= P256_HALF_ORDER).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("round-trips arbitrary byte arrays through base64UrlEncode / base64UrlDecode", () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 512 }), (bytes) => {
        const encoded = base64UrlEncode(bytes);
        expect(encoded).not.toMatch(/[+/=]/);
        const decoded = base64UrlDecode(encoded);
        expect(decoded.equals(Buffer.from(bytes))).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it("round-trips arbitrary UTF-8 brand/batch/serial segments through buildVerifyUrl & parseVerifyUri", () => {
    const segmentArb = fc
      .fullUnicodeString({ minLength: 1, maxLength: 32 })
      .filter((s) => s !== "." && s !== "..");

    fc.assert(
      fc.property(segmentArb, segmentArb, segmentArb, (brand, batch, serial) => {
        const url = buildVerifyUrl("https://veritag.app", brand, batch, serial);
        const parsed = parseVerifyUri(url);
        expect(parsed).toEqual({ brand, batch, serial });
      }),
      { numRuns: 100 },
    );
  });

  it("produces square QR matrices with valid finder corners for payload lengths 0..458", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 0, maxLength: 458 }), (payload) => {
        fc.pre(Buffer.from(payload, "utf8").length <= 458);
        const matrix = encodeQrMatrix(payload);
        const n = matrix.length;
        expect(n).toBeGreaterThanOrEqual(21);
        for (const row of matrix) {
          expect(row.length).toBe(n);
        }

        // Top-left, top-right, and bottom-left 7x7 finder pattern outer corners
        expect(matrix[0]?.[0]).toBe(true);
        expect(matrix[0]?.[6]).toBe(true);
        expect(matrix[6]?.[0]).toBe(true);
        expect(matrix[6]?.[6]).toBe(true);

        expect(matrix[0]?.[n - 1]).toBe(true);
        expect(matrix[0]?.[n - 7]).toBe(true);
        expect(matrix[6]?.[n - 1]).toBe(true);
        expect(matrix[6]?.[n - 7]).toBe(true);

        expect(matrix[n - 1]?.[0]).toBe(true);
        expect(matrix[n - 7]?.[0]).toBe(true);
        expect(matrix[n - 1]?.[6]).toBe(true);
        expect(matrix[n - 7]?.[6]).toBe(true);
      }),
      { numRuns: 50 },
    );
  });
});
