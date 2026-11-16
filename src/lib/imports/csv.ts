// A small CSV reader for imports (Phase 12; the design: our own module with
// tests, no dependency). RFC 4180 with what spreadsheets really write: a UTF-8
// byte-order mark, CRLF or LF, quoted fields with doubled quotes and line
// breaks inside, and "," or ";" (or a tab) as the separator, whichever the
// header line uses most outside quotes. Pure.

const BOM = "﻿";

/** The separator of `text`: the one of , ; and tab that occurs most in the first line outside quotes (a comma on a tie or none). */
export function detectDelimiter(text: string): "," | ";" | "\t" {
  const counts = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === "\n" || ch === "\r")) break;
    else if (!quoted && (ch === "," || ch === ";" || ch === "\t")) counts[ch]++;
  }
  if (counts[";"] > counts[","] && counts[";"] >= counts["\t"]) return ";";
  if (counts["\t"] > counts[","] && counts["\t"] > counts[";"]) return "\t";
  return ",";
}

/**
 * The rows of `text`, each a list of fields as written (quotes removed,
 * nothing trimmed). A trailing line break does not make an empty last row.
 */
export function parseCsv(input: string, delimiter?: "," | ";" | "\t"): string[][] {
  const text = input.startsWith(BOM) ? input.slice(1) : input;
  const sep = delimiter ?? detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field === "") {
      quoted = true;
      i++;
    } else if (ch === sep) {
      row.push(field);
      field = "";
      i++;
    } else if (ch === "\r" || ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += ch === "\r" && text[i + 1] === "\n" ? 2 : 1;
    } else {
      field += ch;
      i++;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/**
 * The text of a CSV file's bytes: UTF-8 (a byte-order mark is dropped later),
 * else Windows-1252, which is what Excel on Windows writes for "CSV (Comma
 * delimited)". Null for a binary file (a NUL byte in the first 8 KB).
 */
export function decodeCsv(bytes: Uint8Array): string | null {
  if (bytes.subarray(0, 8192).includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
