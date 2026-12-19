import { describe, expect, it } from "vitest";
import { VeritagError } from "../src/index.js";

describe("VeritagError", () => {
  it("constructs an Error subclass with code and optional details", () => {
    const err = new VeritagError("Invalid batch root", "ERR_INVALID_ROOT", {
      expected: 32,
      actual: 16,
    });

    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(VeritagError);
    expect(err.name).toBe("VeritagError");
    expect(err.message).toBe("Invalid batch root");
    expect(err.code).toBe("ERR_INVALID_ROOT");
    expect(err.details).toEqual({ expected: 32, actual: 16 });
  });

  it("leaves details undefined when omitted", () => {
    const err = new VeritagError("Unauthorized", "ERR_UNAUTHORIZED");
    expect(err.code).toBe("ERR_UNAUTHORIZED");
    expect(err.details).toBeUndefined();
  });
});
