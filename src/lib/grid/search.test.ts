import { likeContains, quotePostgrest, sanitizeSearch, SEARCH_MAX, searchOr } from "./search";

/**
 * PostgREST's reading of one `col.op.value` condition of an or=(…) list, as
 * its parser does: a value in double quotes runs to the closing quote, a
 * backslash escapes the next character; an unquoted value runs to `,` or `)`.
 */
function parseOr(or: string): { column: string; op: string; value: string }[] {
  const out: { column: string; op: string; value: string }[] = [];
  let i = 0;
  while (i < or.length) {
    const head = /^([a-z_]+)\.([a-z]+)\./.exec(or.slice(i));
    if (!head) throw new Error(`bad condition at ${i}: ${or.slice(i)}`);
    i += head[0].length;
    let value = "";
    if (or[i] === '"') {
      i++;
      while (or[i] !== '"') {
        if (i >= or.length) throw new Error("unterminated quote");
        if (or[i] === "\\") i++;
        value += or[i++];
      }
      i++;
    } else {
      while (i < or.length && or[i] !== "," && or[i] !== ")") value += or[i++];
    }
    out.push({ column: head[1], op: head[2], value });
    if (i < or.length) {
      if (or[i] !== ",") throw new Error(`expected , at ${i}`);
      i++;
    }
  }
  return out;
}

/** Postgres ILIKE with `\` as the escape character. */
function ilike(text: string, pattern: string): boolean {
  let re = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\") re += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    else if (c === "%") re += "[\\s\\S]*";
    else if (c === "_") re += "[\\s\\S]";
    else re += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`, "i").test(text);
}

describe("sanitizeSearch", () => {
  it("keeps what the user typed, trimmed, without * and control characters", () => {
    expect(sanitizeSearch("  ACME_1 ")).toBe("ACME_1");
    expect(sanitizeSearch(`a,b(c)%d\\e"f'g`)).toBe(`a,b(c)%d\\e"f'g`);
    expect(sanitizeSearch("a*b\u0000c")).toBe("abc");
  });

  it("a query of only stripped characters is no search", () => {
    for (const q of ["", "   ", "*", " ** ", "\u0007"]) expect(sanitizeSearch(q)).toBe("");
  });

  it("is at most SEARCH_MAX characters", () => {
    expect(sanitizeSearch("x".repeat(80))).toHaveLength(SEARCH_MAX);
  });
});

describe("searchOr", () => {
  const COLS = ["invoice_number", "customer_name"] as const;

  it("is null without a search", () => {
    expect(searchOr("  ", COLS)).toBeNull();
    expect(searchOr("***", COLS)).toBeNull();
    expect(searchOr("acme", [])).toBeNull();
  });

  it("searches every column with one quoted, escaped pattern", () => {
    expect(searchOr("ACME", COLS)).toBe('invoice_number.ilike."%ACME%",customer_name.ilike."%ACME%"');
  });

  it("% and _ match themselves, not any text (QA MON-5)", () => {
    const pattern = parseOr(searchOr("_", COLS)!)[0].value;
    expect(ilike("INV_7", pattern)).toBe(true);
    expect(ilike("INV7", pattern)).toBe(false);
    const pct = parseOr(searchOr("5%", COLS)!)[0].value;
    expect(ilike("Discount 5% net", pct)).toBe(true);
    expect(ilike("Discount 50 net", pct)).toBe(false);
    const back = parseOr(searchOr("a\\b", COLS)!)[0].value;
    expect(ilike("xa\\by", back)).toBe(true);
    expect(ilike("xaby", back)).toBe(false);
  });

  it("commas, parentheses, dots, quotes and backslashes cannot end the condition or add one", () => {
    for (const q of ['a,b', 'x),id.eq.1', 'say "hi"', 'c:\\d\\', '").or(id.not.is.null', "o'neil", "a.b.c"]) {
      const conds = parseOr(searchOr(q, COLS)!);
      expect(conds.map((c) => [c.column, c.op])).toEqual([
        ["invoice_number", "ilike"],
        ["customer_name", "ilike"],
      ]);
      expect(conds[0].value).toBe(likeContains(q));
      expect(ilike(`..${q}..`, conds[0].value)).toBe(true);
    }
  });

  it("quotes like PostgREST reads them back", () => {
    expect(quotePostgrest('a"b\\c')).toBe('"a\\"b\\\\c"');
    expect(likeContains("50%_\\")).toBe("%50\\%\\_\\\\%");
  });
});
