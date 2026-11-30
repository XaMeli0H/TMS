// Fictional Safety data of the two demo rooms (Phase 7): Safety papers in
// every state and a few accidents. Every name, place and event here is
// invented. A date is a number: days from the room's today (negative = past),
// so the states stay current whenever the seed runs. The owners are the
// master data's (scripts/seed-data/master-data.ts) by driver or unit number;
// scripts/seed-steps/safety.ts writes these, and the end-to-end checks
// (e2e/safety.spec.ts) rely on the rows marked below.
import type { AccidentStatus, ComplianceItemKind, ComplianceOwnerType } from "@/types/database";
import type { RoomKey } from "./foundation";

export type SeedPaper = {
  readonly owner: ComplianceOwnerType;
  /** The driver number or unit number in the room. */
  readonly number: string;
  readonly kind: ComplianceItemKind;
  readonly title?: string;
  readonly expiresIn: number;
  readonly note?: string;
};

export type SeedAccident = {
  /** Days and hours before the seed's now. */
  readonly daysAgo: number;
  readonly hour: number;
  readonly driver: string | null;
  readonly truck: string | null;
  readonly trailer: string | null;
  readonly city: string;
  readonly state: string;
  /** Unique per room: the seed finds an accident it wrote by this text. */
  readonly description: string;
  readonly severity: "minor" | "major";
  readonly dotRecordable: boolean;
  readonly injuries: number;
  readonly towAway: boolean;
  readonly citation: boolean;
  readonly preventable: "yes" | "no" | "undetermined";
  readonly damageCents: number | null;
  readonly status: AccidentStatus;
  /** The status was set this many days ago (status_changed_at); a closed one is closed then. */
  readonly statusDaysAgo: number;
  /** Closed this many days ago with the note; open without. */
  readonly closed?: { daysAgo: number; note: string };
  readonly notes?: string;
};

export const SAFETY_PAPERS: Record<RoomKey, readonly SeedPaper[]> = {
  demo: [
    // e2e: expired, on Terrence Holloway (D-102).
    { owner: "driver", number: "D-102", kind: "annual_review", expiresIn: -5, note: "Review meeting to be booked." },
    // e2e: expiring, on Angela Ruiz (D-103).
    { owner: "driver", number: "D-103", kind: "mvr", expiresIn: 12 },
    { owner: "driver", number: "D-105", kind: "clearinghouse_query", expiresIn: 150 },
    { owner: "driver", number: "D-101", kind: "drug_test", expiresIn: 240, note: "Random pool." },
    { owner: "truck", number: "1032", kind: "insurance", expiresIn: 9, note: "Physical damage policy." },
    { owner: "truck", number: "1036", kind: "ifta_decal", expiresIn: 46 },
    { owner: "trailer", number: "27735", kind: "other", title: "Port access permit", expiresIn: -2 },
  ],
  other: [{ owner: "truck", number: "1041", kind: "insurance", expiresIn: 10, note: "Kestrel route policy." }],
};

export const SAFETY_ACCIDENTS: Record<RoomKey, readonly SeedAccident[]> = {
  demo: [
    {
      daysAgo: 20,
      hour: 9,
      driver: "D-106",
      truck: "1036",
      trailer: "27726",
      city: "Bloomington",
      state: "IL",
      description: "Backing onto a receiver's dock, the trailer clipped a bollard and bent a door hinge.",
      severity: "minor",
      dotRecordable: false,
      injuries: 0,
      towAway: false,
      citation: false,
      preventable: "yes",
      damageCents: 185_000,
      status: "closed",
      statusDaysAgo: 10,
      closed: { daysAgo: 10, note: "Hinge replaced in the shop. No claim filed." },
    },
    {
      daysAgo: 4,
      hour: 17,
      driver: "D-107",
      truck: "1037",
      trailer: "27727",
      city: "Gary",
      state: "IN",
      description: "Rear-ended at a red light by a passenger car; the car was towed from the scene.",
      severity: "major",
      dotRecordable: true,
      injuries: 1,
      towAway: true,
      citation: false,
      preventable: "undetermined",
      damageCents: 1_240_000,
      status: "waiting_police_report",
      statusDaysAgo: 2,
      notes: "Police report requested. Driver checked at urgent care and released.",
    },
    {
      daysAgo: 1,
      hour: 7,
      driver: "D-102",
      truck: "1032",
      trailer: null,
      city: "Joliet",
      state: "IL",
      description: "A loose strap tore the tractor's side fairing at a fuel stop.",
      severity: "minor",
      dotRecordable: false,
      injuries: 0,
      towAway: false,
      citation: false,
      preventable: "undetermined",
      damageCents: null,
      status: "open",
      statusDaysAgo: 1,
    },
    {
      daysAgo: 12,
      hour: 14,
      driver: "D-103",
      truck: "1036",
      trailer: "27726",
      city: "Davenport",
      state: "IA",
      description: "Sideswiped by a box truck while changing lanes near an exit ramp.",
      severity: "minor",
      dotRecordable: false,
      injuries: 0,
      towAway: false,
      citation: true,
      preventable: "no",
      damageCents: 640_000,
      status: "waiting_insurance",
      statusDaysAgo: 3,
      notes: "Claim opened with the other driver's insurer.",
    },
    {
      daysAgo: 9,
      hour: 6,
      driver: "D-105",
      truck: "1037",
      trailer: null,
      city: "Elkhart",
      state: "IN",
      description: "Deer strike at dawn; the hood and a headlight were crushed.",
      severity: "minor",
      dotRecordable: false,
      injuries: 0,
      towAway: false,
      citation: false,
      preventable: "no",
      damageCents: 380_000,
      status: "in_repair",
      statusDaysAgo: 5,
    },
  ],
  other: [
    {
      daysAgo: 7,
      hour: 11,
      driver: "D-101",
      truck: "1041",
      trailer: null,
      city: "Peoria",
      state: "IL",
      description: "Mirror struck by a passing truck on a narrow ramp.",
      severity: "minor",
      dotRecordable: false,
      injuries: 0,
      towAway: false,
      citation: false,
      preventable: "no",
      damageCents: 42_000,
      status: "open",
      statusDaysAgo: 7,
    },
  ],
};
