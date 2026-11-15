import { MAINTENANCE_ERROR_CODES, maintenanceErrorCode } from "./db-errors";
import { errorMessage } from "@/lib/errors/messages";

describe("maintenanceErrorCode", () => {
  it("reads the raised codes, a refused right and a table check", () => {
    expect(maintenanceErrorCode({ code: "P0001", message: "note_required" })).toBe("note_required");
    expect(maintenanceErrorCode({ code: "42501", message: "permission denied for table repair_orders" })).toBe("forbidden");
    expect(maintenanceErrorCode({ code: "23514", message: "violates check constraint" })).toBe("invalid_input");
  });
  it("knows nothing else", () => {
    expect(maintenanceErrorCode({ code: "P0001", message: "something_else" })).toBeNull();
    expect(maintenanceErrorCode({ code: "08006", message: "connection" })).toBeNull();
  });
  it("has a sentence for every code", () => {
    for (const c of MAINTENANCE_ERROR_CODES) expect(errorMessage(c)).not.toBe("Something went wrong. Try again.");
  });
});
