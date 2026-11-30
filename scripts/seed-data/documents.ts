// Demo files and cases for Phase 4 (load documents). The files are real and
// small, and their bytes are built here from nothing: a one-page PDF and a
// 1x1 PNG. Nothing is read from disk. Fictional text only. The end-to-end
// checks (e2e/documents.spec.ts) reuse the same builders for what they upload.
import { deflateSync } from "node:zlib";

/** A minimal valid one-page PDF showing `text` (ASCII, no parentheses or backslashes). */
export function buildPdf(text: string): Uint8Array {
  const safe = text.replace(/[^\x20-\x7e]|[()\\]/g, " ");
  const stream = `BT /F1 14 Tf 72 720 Td (${safe}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** A valid 8x8 grey PNG (`shade` 0-255), a stand-in for a phone photo of a signed paper. */
export function buildPng(shade = 200): Uint8Array {
  const size = 8;
  const header = new Uint8Array(13);
  const hv = new DataView(header.buffer);
  hv.setUint32(0, size);
  hv.setUint32(4, size);
  header.set([8, 0, 0, 0, 0], 8); // 8 bits, grey, deflate, no filter method change, no interlace
  const raw = new Uint8Array((size + 1) * size);
  for (let y = 0; y < size; y++) raw.fill(shade, y * (size + 1) + 1, (y + 1) * (size + 1));
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export type SeedDocument = {
  kind: "rate_confirmation" | "bol" | "pod";
  name: string;
  file: "pdf" | "png";
  /** Who filed it: an office member (by email) or the load's driver link. */
  by: "dispatch@demo.tms.local" | "driver_link";
  /** What the review ends as: left pending, accepted, or rejected with a reason. */
  review: "pending" | "accepted" | { rejected: string };
};

/** Demo Carrier loads by customer reference, and the files each gets. A reference that is not in the room is skipped with a note. */
export const DEMO_DOCUMENTS: readonly { ref: string; documents: readonly SeedDocument[]; activeLink?: true }[] = [
  // Delivered, paperwork complete: both files accepted.
  {
    ref: "JBH-60118",
    documents: [
      { kind: "rate_confirmation", name: "JBH-60118 rate confirmation.pdf", file: "pdf", by: "dispatch@demo.tms.local", review: "accepted" },
      { kind: "pod", name: "JBH-60118 signed POD.pdf", file: "pdf", by: "dispatch@demo.tms.local", review: "accepted" },
    ],
  },
  // Delivered, the driver sent the POD photo from the link: waiting for the office.
  { ref: "LS883907", documents: [{ kind: "pod", name: "driver photo POD.png", file: "png", by: "driver_link", review: "pending" }] },
  // Delivered, the BOL was sent back.
  {
    ref: "RXO-769925",
    documents: [{ kind: "bol", name: "RXO-769925 BOL scan.pdf", file: "pdf", by: "dispatch@demo.tms.local", review: { rejected: "Signature is missing. Send the signed copy." } }],
  },
  // On the road, with a driver link in the driver's hands.
  { ref: "SNI-448033", documents: [], activeLink: true },
  // Billed, the void-and-reissue load of e2e/accounting.spec.ts: the three papers an invoice needs (company rules), accepted.
  {
    ref: "UF-2207731",
    documents: [
      { kind: "rate_confirmation", name: "UF-2207731 rate confirmation.pdf", file: "pdf", by: "dispatch@demo.tms.local", review: "accepted" },
      { kind: "bol", name: "UF-2207731 signed BOL.pdf", file: "pdf", by: "dispatch@demo.tms.local", review: "accepted" },
      { kind: "pod", name: "UF-2207731 signed POD.pdf", file: "pdf", by: "dispatch@demo.tms.local", review: "accepted" },
    ],
  },
];

/** Room files of Demo Carrier (migration 0035): a registration on one truck, an insurance certificate on the company. Fictional, tiny PDFs. */
export const DEMO_ROOM_FILES = [
  { owner: { type: "truck", unit: "1031" }, kind: "registration", name: "Truck 1031 registration.pdf", by: "owner@demo.tms.local" },
  { owner: { type: "company" }, kind: "insurance_certificate", name: "Demo Carrier insurance certificate.pdf", by: "owner@demo.tms.local" },
] as const;
