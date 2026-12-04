// Demo Carrier's company files (Files section, 0048) and load comments.
// Fictional, tiny PDFs; addresses end in @demo.tms.local.
import type { CompanyFileLinkType, CompanyFolderKey } from "@/types/database";

/** Days from the day the seed runs; null: no expiry date. */
export const DEMO_COMPANY_FILES: readonly { folder: CompanyFolderKey; category: string | null; name: string; note: string | null; expiresInDays: number | null; link: { type: Extract<CompanyFileLinkType, "truck">; unit: string } | null }[] = [
  { folder: "company_documentation", category: "Authority", name: "Demo Carrier operating authority.pdf", note: null, expiresInDays: null, link: null },
  { folder: "vehicle_maintenance", category: "Annual inspections", name: "Truck 1034 annual inspection.pdf", note: "Passed", expiresInDays: 20, link: { type: "truck", unit: "1034" } },
  { folder: "ifta", category: null, name: "Demo Carrier IFTA license.pdf", note: null, expiresInDays: 120, link: null },
  { folder: "factoring", category: null, name: "Demo factoring agreement.pdf", note: null, expiresInDays: null, link: null },
];

/** The load (customer reference) whose card shows a short thread. */
export const DEMO_COMMENTS: { ref: string; comments: readonly { by: string; body: string }[] } = {
  ref: "3146630",
  comments: [
    { by: "dispatch@demo.tms.local", body: "Receiver asked us to call one hour before arrival." },
    { by: "owner@demo.tms.local", body: "Customer confirmed the dock number by phone." },
  ],
};
