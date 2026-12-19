// @vitest-environment jsdom
import { Buffer } from "buffer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RegistryContract } from "@veritag/sdk";
import {
  PUBLIC_CONFIG,
  verifyProduct,
  verifyViaDirectSorobanRpc,
} from "../lib/stellar.js";

const BRAND = "GB7TAYRUZGE6TVT7NHP5SMIZRNQA6PLM423EYISAOAP3MKYIQMVYP2JO";
const BATCH = "6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b";
const SERIAL = "SN-2026-0001";

describe("Direct Soroban RPC fallback (#292)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("returns soroban-rpc-direct with live ledgerSequence when API is offline but RPC responds", async () => {
    const merkleRoot = Buffer.alloc(32, 0xaa);
    const mockClient = {
      get_brand: vi.fn().mockResolvedValue({
        result: {
          admin: BRAND,
          domain: "chronos.swiss",
          verified: true,
        },
      }),
      get_batch: vi.fn().mockResolvedValue({
        result: {
          brand: BRAND,
          merkle_root: merkleRoot,
          warranty_months: 24,
          recalled: false,
        },
      }),
      get_unit: vi.fn().mockResolvedValue({
        result: {
          owner: "GD7Q2ABCDEFGHIJKLMNOPQRSTUVWXYZ9X4K",
          status: RegistryContract.UnitStatus.Active,
          activated_at: 1_700_000_000,
          warranty_expiry: 1_760_000_000,
          warranty_valid: true,
          claims_used: 1,
          duplicate_attempts: 0,
          transfer_count: 2,
          batch_recalled: false,
        },
      }),
    };

    vi.spyOn(RegistryContract, "Client").mockImplementation(
      () => mockClient as unknown as RegistryContract.Client,
    );

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === PUBLIC_CONFIG.rpcUrl) {
          return new Response(JSON.stringify({ result: { sequence: 987654 } }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        throw new Error("API offline");
      }),
    );

    const summary = await verifyProduct(BRAND, BATCH, SERIAL);
    expect(summary.source).toBe("soroban-rpc-direct");
    expect(summary.ledgerSequence).toBe(987654);
    expect(summary.status).toBe("AuthenticActive");
    expect(summary.authentic).toBe(true);
    expect(summary.brand.domain).toBe("chronos.swiss");
    expect(summary.batch?.merkleRoot).toBe(merkleRoot.toString("hex"));
    expect(summary.unit?.ownershipTransfers).toBe(2);
    expect(mockClient.get_brand).toHaveBeenCalledWith({ brand: BRAND });
    expect(mockClient.get_batch).toHaveBeenCalledTimes(1);
    expect(mockClient.get_unit).toHaveBeenCalledTimes(1);
  });

  it("maps unactivated and recalled batches via verifyViaDirectSorobanRpc", async () => {
    const mockClient = {
      get_brand: vi.fn().mockResolvedValue({
        result: { admin: BRAND, domain: "chronos.swiss", verified: true },
      }),
      get_batch: vi.fn().mockResolvedValue({
        result: {
          brand: BRAND,
          merkle_root: Buffer.alloc(32, 0xbb),
          warranty_months: 12,
          recalled: true,
        },
      }),
      get_unit: vi.fn().mockResolvedValue({ result: undefined }),
    };

    vi.spyOn(RegistryContract, "Client").mockImplementation(
      () => mockClient as unknown as RegistryContract.Client,
    );

    const result = await verifyViaDirectSorobanRpc(
      BRAND,
      BATCH,
      SERIAL,
      Promise.resolve(555000),
    );
    expect(result).not.toBeNull();
    expect(result?.source).toBe("soroban-rpc-direct");
    expect(result?.status).toBe("Recalled");
    expect(result?.unit).toBeNull();
    expect(result?.ledgerSequence).toBe(555000);
  });

  it("falls back to demo-preview only when both API and RPC are unreachable", async () => {
    vi.spyOn(RegistryContract, "Client").mockImplementation(() => {
      throw new Error("RPC unreachable");
    });

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network down")));

    const summary = await verifyProduct(BRAND, BATCH, SERIAL);
    expect(summary.source).toBe("demo-preview");
    expect(summary.ledgerSequence).toBeNull();
    expect(summary.chainRpcSimulated).toBe(false);
  });
});
