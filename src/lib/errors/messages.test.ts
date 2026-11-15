import { normalizeUsPhone } from "@/lib/format/us";
import { errorMessage } from "./messages";

describe("errorMessage", () => {
  it("m2: the phone refusal names the real rule, with an example the check accepts", () => {
    expect(errorMessage("invalid_phone")).toBe("Enter a valid US phone number, like 312-555-0100.");
    expect(normalizeUsPhone("312-555-0100")).not.toBeNull();
    // Ten digits, still refused: the area code and the exchange cannot start with 0 or 1.
    expect(normalizeUsPhone("5551234567")).toBeNull();
    expect(normalizeUsPhone("(312) 155-0100")).toBeNull();
  });

  it("no_room is true for a person never invited, deactivated or whose company was archived (fix round 1, ruling 2)", () => {
    expect(errorMessage("no_room")).toBe("You have no active company. Ask your company's admin for access.");
  });

  it("self_rights is the sentence the member form shows under one's own locked rights (fix round 1, ruling 4)", () => {
    expect(errorMessage("self_rights")).toBe("You can't change your own rights.");
  });

  it("an unknown code gets the generic sentence", () => {
    expect(errorMessage("no_such_code")).toBe("Something went wrong. Try again.");
  });
});
