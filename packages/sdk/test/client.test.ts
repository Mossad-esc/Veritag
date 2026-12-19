import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import {
  type AccountFactoryContract,
  type RegistryContract,
  VeritagClient,
  VeritagError,
  buildVerifyUrl,
  computeSecretHash,
  computeSerialHash,
  derivePasskeySalt,
  sha256,
  verifyMerkleProof,
} from "../src/index.js";

describe("@veritag/sdk VeritagClient", () => {
  const rpcUrl = "https://soroban-testnet.stellar.org";
  const networkPassphrase = "Test SDF Network ; September 2015";
  const registryContractId = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM";
  const accountFactoryContractId = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFCT4";

  it("prepares batches with deterministic unit IDs, Merkle root, and verifiable proofs", () => {
    const client = new VeritagClient({
      rpcUrl,
      networkPassphrase,
      registryContractId,
    });

    const brand = Keypair.random().publicKey();
    const batchId = sha256("BATCH-2026-Q1");
    const prepared = client.prepareBatch(brand, batchId, [
      { serial: "SN-001", secret: "SEC-001", metadata: "color=black" },
      { serial: "SN-002", secret: "SEC-002" },
      { serial: "SN-003", secret: "SEC-003" },
    ]);

    expect(prepared.brandAddress).toBe(brand);
    expect(prepared.batchId.equals(batchId)).toBe(true);
    expect(prepared.unitCount).toBe(3);
    expect(prepared.units).toHaveLength(3);

    for (const unit of prepared.units) {
      expect(unit.unitId.length).toBe(32);
      expect(verifyMerkleProof(prepared.merkleRoot, unit.leaf, unit.proof)).toBe(true);
    }
  });

  it("verifies a unit by URL via the registry client", async () => {
    const brand = Keypair.random().publicKey();
    const batchHex = "ab".repeat(32);
    const serial = "SN-900";
    const secret = "top-secret-900";
    const proof = [sha256("sibling-0"), sha256("sibling-1")];

    const mockResult = {
      activated: false,
      activated_at: 0n,
      batch_expired: false,
      batch_frozen: false,
      batch_recalled: false,
      brand_verified: true,
      claims_used: 0,
      duplicate_attempts: 0,
      owner: undefined,
      proof_valid: true,
      status: 1,
      unit_id: sha256("unit-id"),
      warranty_expiry: 0n,
      warranty_valid: false,
    };

    const verify_serial = vi.fn().mockResolvedValue({ result: mockResult });
    const mockRegistry = { verify_serial } as unknown as RegistryContract.Client;

    const client = new VeritagClient({
      rpcUrl,
      networkPassphrase,
      registryContractId,
      registryClient: mockRegistry,
    });

    const url = buildVerifyUrl("https://veritag.app", brand, batchHex, serial, secret);
    const res = await client.verifyUnitByUrl(url, secret, proof);

    expect(res).toEqual(mockResult);
    expect(verify_serial).toHaveBeenCalledTimes(1);
    const callArg = verify_serial.mock.calls[0]?.[0];
    expect(callArg.brand).toBe(brand);
    expect(callArg.batch_id.toString("hex")).toBe(batchHex);
    expect(callArg.serial_hash.equals(computeSerialHash(serial))).toBe(true);
    expect(callArg.secret_hash.equals(computeSecretHash(secret))).toBe(true);
    expect(callArg.proof).toHaveLength(2);
  });

  it("predicts passkey wallet addresses via AccountFactoryClient", async () => {
    const predictedAddress = "CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBR5Q";
    const get_address = vi.fn().mockResolvedValue({ result: predictedAddress });
    const mockFactory = { get_address } as unknown as AccountFactoryContract.Client;

    const client = new VeritagClient({
      rpcUrl,
      networkPassphrase,
      registryContractId,
      accountFactoryContractId,
      accountFactoryClient: mockFactory,
    });

    const address = await client.predictPasskeyWalletAddress("cred-xyz");
    expect(address).toBe(predictedAddress);
    expect(get_address).toHaveBeenCalledWith({ salt: derivePasskeySalt("cred-xyz") });
  });

  it("throws VeritagError when accountFactoryContractId is missing or verifyUrl is invalid", async () => {
    const client = new VeritagClient({
      rpcUrl,
      networkPassphrase,
      registryContractId,
    });

    await expect(client.predictPasskeyWalletAddress("cred-1")).rejects.toThrow(VeritagError);
    await expect(client.verifyUnitByUrl("https://veritag.app/invalid", "sec", [])).rejects.toThrow(
      VeritagError,
    );
  });
});
