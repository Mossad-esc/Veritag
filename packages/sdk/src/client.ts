import { Buffer } from "buffer";
import * as AccountFactoryContract from "./generated/account_factory.js";
import * as RegistryContract from "./generated/contract.js";
import { VeritagError } from "./errors.js";
import type { BatchUnitInput } from "./ingestion.js";
import {
  MerkleTree,
  computeLeaf,
  computeSecretHash,
  computeSerialHash,
  computeUnitId,
  hexToBytes32,
  sha256,
} from "./merkle.js";
import { parseVerifyUri } from "./qr.js";
import { derivePasskeySalt } from "./webauthn.js";

export interface VeritagClientOptions {
  rpcUrl: string;
  networkPassphrase: string;
  registryContractId: string;
  accountFactoryContractId?: string;
  registryClient?: RegistryContract.Client;
  accountFactoryClient?: AccountFactoryContract.Client;
}

export interface PreparedBatchUnit {
  serial: string;
  secret: string;
  metadata?: string;
  serialHash: Buffer;
  secretHash: Buffer;
  leaf: Buffer;
  unitId: Buffer;
  proof: Buffer[];
}

export interface PreparedBatch {
  brandAddress: string;
  batchId: Buffer;
  merkleRoot: Buffer;
  unitCount: number;
  units: PreparedBatchUnit[];
}

function resolveBatchId(batchId: Uint8Array | string): Buffer {
  if (typeof batchId === "string") {
    if (/^(0x)?[0-9a-fA-F]{64}$/.test(batchId)) {
      return hexToBytes32(batchId);
    }
    return sha256(batchId);
  }
  if (batchId.length !== 32) {
    throw new VeritagError(
      `Expected 32-byte batchId, received ${batchId.length} bytes`,
      "INVALID_BATCH_ID",
    );
  }
  return Buffer.from(batchId);
}

/**
 * High-level facade over Veritag's Soroban contract clients and cryptographic helpers.
 */
export class VeritagClient {
  readonly registry: RegistryContract.Client;
  readonly accountFactory?: AccountFactoryContract.Client;

  constructor(options: VeritagClientOptions) {
    this.registry =
      options.registryClient ??
      new RegistryContract.Client({
        contractId: options.registryContractId,
        rpcUrl: options.rpcUrl,
        networkPassphrase: options.networkPassphrase,
      });

    if (options.accountFactoryClient) {
      this.accountFactory = options.accountFactoryClient;
    } else if (options.accountFactoryContractId) {
      this.accountFactory = new AccountFactoryContract.Client({
        contractId: options.accountFactoryContractId,
        rpcUrl: options.rpcUrl,
        networkPassphrase: options.networkPassphrase,
      });
    }
  }

  /**
   * Computes serial/secret hashes, unit IDs, Merkle tree root, and per-unit Merkle proofs
   * for a production batch ready to be committed on-chain.
   */
  prepareBatch(
    brandAddress: string,
    batchId: Uint8Array | string,
    units: readonly BatchUnitInput[],
  ): PreparedBatch {
    if (units.length === 0) {
      throw new VeritagError("Cannot prepare a batch with zero units", "EMPTY_BATCH");
    }

    const batchIdBytes = resolveBatchId(batchId);
    const hashedUnits = units.map((unit) => {
      const serialHash = computeSerialHash(unit.serial);
      const secretHash = computeSecretHash(unit.secret);
      const leaf = computeLeaf(serialHash, secretHash);
      const unitId = computeUnitId(brandAddress, batchIdBytes, serialHash);
      return {
        serial: unit.serial,
        secret: unit.secret,
        metadata: unit.metadata,
        serialHash,
        secretHash,
        leaf,
        unitId,
      };
    });

    const tree = new MerkleTree(hashedUnits.map((u) => u.leaf));
    const preparedUnits: PreparedBatchUnit[] = hashedUnits.map((u, idx) => ({
      ...u,
      proof: tree.getProof(idx),
    }));

    return {
      brandAddress,
      batchId: batchIdBytes,
      merkleRoot: tree.root,
      unitCount: preparedUnits.length,
      units: preparedUnits,
    };
  }

  /**
   * Parses a Veritag verification URL or deep link and simulates `verify_serial`
   * against the registry contract.
   */
  async verifyUnitByUrl(
    verifyUrl: string,
    secret: string,
    proof: readonly Uint8Array[],
  ): Promise<RegistryContract.VerifyResult> {
    const parsed = parseVerifyUri(verifyUrl);
    if (!parsed) {
      throw new VeritagError("Invalid verification URI", "INVALID_VERIFY_URI", { verifyUrl });
    }

    const batchId = resolveBatchId(parsed.batch);
    const serialHash = computeSerialHash(parsed.serial);
    const secretHash = computeSecretHash(secret);

    const tx = await this.registry.verify_serial({
      brand: parsed.brand,
      batch_id: batchId,
      serial_hash: serialHash,
      proof: proof.map((p) => Buffer.from(p)),
      secret_hash: secretHash,
    });
    return tx.result;
  }

  /**
   * Derives the deterministic passkey salt for `credentialId` and queries the
   * AccountFactory contract for the predicted wallet address.
   */
  async predictPasskeyWalletAddress(credentialId: Uint8Array | string): Promise<string> {
    if (!this.accountFactory) {
      throw new VeritagError(
        "accountFactoryContractId is required to predict passkey wallet addresses",
        "MISSING_ACCOUNT_FACTORY",
      );
    }

    const salt = derivePasskeySalt(credentialId);
    const tx = await this.accountFactory.get_address({ salt });
    return tx.result;
  }
}
