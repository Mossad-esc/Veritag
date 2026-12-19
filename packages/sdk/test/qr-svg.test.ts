import jsQR from "jsqr";
import { describe, expect, it } from "vitest";
import {
  type QrEccLevel,
  encodeQrMatrix,
  generateQrDataUrl,
  generateQrSvg,
} from "../src/qr-svg.js";

function matrixToRgba(matrix: boolean[][], scale = 4, quietZone = 4) {
  const modules = matrix.length;
  const dim = (modules + quietZone * 2) * scale;
  const data = new Uint8ClampedArray(dim * dim * 4);
  data.fill(255);

  for (let r = 0; r < modules; r++) {
    const row = matrix[r]!;
    for (let c = 0; c < modules; c++) {
      if (!row[c]) continue;
      for (let sy = 0; sy < scale; sy++) {
        for (let sx = 0; sx < scale; sx++) {
          const py = (r + quietZone) * scale + sy;
          const px = (c + quietZone) * scale + sx;
          const idx = (py * dim + px) * 4;
          data[idx] = 0;
          data[idx + 1] = 0;
          data[idx + 2] = 0;
          data[idx + 3] = 255;
        }
      }
    }
  }

  return { data, width: dim, height: dim };
}

describe("@veritag/sdk qr-svg ECC & mask evaluation", () => {
  const eccLevels: QrEccLevel[] = ["L", "M", "Q", "H"];
  const payloads = [
    "VERITAG-1",
    "https://veritag.app/v/GBRAND123/" + "a".repeat(64) + "/SN-001#s=secret123",
    "https://veritag.stellar.org/v/GABCDEFGHIJKLMNOP/" +
      "f".repeat(64) +
      "/SERIAL-2026-000999?ref=label#s=super-secret-token-with-extra-entropy-987654321",
  ];

  for (const eccLevel of eccLevels) {
    it(`encodes and decodes payloads cleanly at ECC level ${eccLevel}`, () => {
      for (const payload of payloads) {
        const matrix = encodeQrMatrix(payload, eccLevel);
        const { data, width, height } = matrixToRgba(matrix);
        const decoded = jsQR(data, width, height);
        expect(decoded?.data).toBe(payload);
      }
    });
  }

  it("supports eccLevel option in generateQrSvg and generateQrDataUrl", () => {
    const payload = "https://veritag.app/v/GABC/batch/SN-1#s=sec";
    const svg = generateQrSvg(payload, { eccLevel: "H", label: "ECC-H" });
    expect(svg).toContain("<svg");
    expect(svg).toContain("<title>ECC-H</title>");

    const dataUrl = generateQrDataUrl(payload, { eccLevel: "Q" });
    expect(dataUrl.startsWith("data:image/svg+xml;base64,")).toBe(true);
  });
});
