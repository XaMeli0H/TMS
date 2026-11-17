import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { FIELD_CLASS, Input, phoneHints } from "./input";

afterEach(cleanup);

describe("Input on a phone (docs/mobile.md)", () => {
  it("is 44px tall with 16px text below 768px only (no zoom on focus in iOS)", () => {
    expect(FIELD_CLASS).toContain("max-md:min-h-11");
    expect(FIELD_CLASS).toContain("max-md:text-base");
  });

  it("gives an email or phone field its keyboard, and a number field no autofill and a done key", () => {
    expect(phoneHints({ type: "email" })).toEqual({ inputMode: "email", autoCapitalize: "none", spellCheck: false });
    expect(phoneHints({ type: "tel" })).toEqual({ inputMode: "tel" });
    expect(phoneHints({ inputMode: "decimal" })).toEqual({ autoComplete: "off", enterKeyHint: "done" });
    expect(phoneHints({ inputMode: "numeric" })).toEqual({ autoComplete: "off", enterKeyHint: "done" });
    expect(phoneHints({ type: "text" })).toEqual({});
  });

  it("never overrides what the caller chose", () => {
    render(<Input aria-label="Email" type="email" name="e" inputMode="text" autoComplete="username" />);
    const el = screen.getByLabelText("Email");
    expect(el).toHaveAttribute("inputmode", "text");
    expect(el).toHaveAttribute("autocomplete", "username");
    expect(el).toHaveAttribute("autocapitalize", "none");
  });

  it("renders the hints on the element", () => {
    render(<Input aria-label="Amount" name="amount" inputMode="decimal" />);
    const el = screen.getByLabelText("Amount");
    expect(el).toHaveAttribute("autocomplete", "off");
    expect(el).toHaveAttribute("enterkeyhint", "done");
  });
});
