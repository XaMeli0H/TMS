// Fictional demo repair orders (Phase 8): at least one in every state, so
// every tab and every control of the Maintenance screen has something to
// show, and costs over the last 12 months on a few trucks' cards. Days are
// counted back from the seed's today in the room's zone. Every vendor, name
// and invoice number is invented.
//
// The units are chosen so the loads screens are not disturbed: the open
// repairs that the loads warn about (in service, or urgent and still open)
// are on truck 1041 and trailer 27732, which no live demo load uses; the e2e
// reports its own problem on another truck and closes it again.
import type { AssetType, RepairKind, RepairStatus, RepairUrgency } from "@/types/database";
import type { RoomKey } from "./foundation";

export type SeedRepair = {
  unit: { type: AssetType; number: string };
  problem: string;
  kind: RepairKind;
  urgency: RepairUrgency;
  status: RepairStatus;
  reportedBy: string | null;
  /** Days before today. */
  reportedDaysAgo: number;
  /** Days before today (negative: ahead). Scheduled and later have one. */
  scheduledDaysAgo: number | null;
  /** Days before today; completed only. */
  completedDaysAgo: number | null;
  vendor: string | null;
  odometerMi: number | null;
  partsCents: number | null;
  laborCents: number | null;
  vendorInvoice: string | null;
  notes: string | null;
  /** Steps back on the way (the note is in the history), and a cancellation's note. */
  backNote?: string;
  cancelNote?: string;
};

const r = (x: Partial<SeedRepair> & Pick<SeedRepair, "unit" | "problem" | "kind" | "urgency" | "status" | "reportedDaysAgo">): SeedRepair => ({
  reportedBy: null,
  scheduledDaysAgo: null,
  completedDaysAgo: null,
  vendor: null,
  odometerMi: null,
  partsCents: null,
  laborCents: null,
  vendorInvoice: null,
  notes: null,
  ...x,
});
const truck = (number: string) => ({ type: "truck" as const, number });
const trailer = (number: string) => ({ type: "trailer" as const, number });

export const DEMO_REPAIRS: readonly SeedRepair[] = [
  // Open: in service (the loads warn about it), urgent reported, scheduled, low reported.
  r({
    unit: truck("1041"), problem: "Engine derate with a DEF system fault code; check engine light stays on.", kind: "repair", urgency: "urgent", status: "in_service",
    reportedBy: "Night dispatch", reportedDaysAgo: 6, scheduledDaysAgo: 4, vendor: "Midway Diesel Service", odometerMi: 702_118, partsCents: 184_000, notes: "Parts estimate from the shop; labor quoted after diagnosis.",
  }),
  r({ unit: trailer("27732"), problem: "Rear door hinge cracked; the right door will not seal.", kind: "repair", urgency: "urgent", status: "reported", reportedBy: "Yard check", reportedDaysAgo: 1 }),
  r({
    unit: truck("1033"), problem: "Annual DOT inspection due this month.", kind: "inspection", urgency: "normal", status: "scheduled", reportedBy: "Safety calendar",
    reportedDaysAgo: 9, scheduledDaysAgo: -6, vendor: "Lakeside Truck Center", backNote: "Shop moved the slot to next week.",
  }),
  r({ unit: truck("1035"), problem: "Steer tires worn to 5/32 in.", kind: "tires", urgency: "low", status: "reported", reportedBy: "Pre-trip inspection", reportedDaysAgo: 3, odometerMi: 96_310 }),
  // Completed: costs on the cards, one outside the 12 months.
  r({
    unit: truck("1031"), problem: "Air leak at the left brake chamber.", kind: "repair", urgency: "urgent", status: "completed", reportedBy: "Driver", reportedDaysAgo: 23,
    scheduledDaysAgo: 22, completedDaysAgo: 20, vendor: "Lakeside Truck Center", odometerMi: 411_020, partsCents: 18_640, laborCents: 24_000, vendorInvoice: "LTC-40912",
  }),
  r({
    unit: truck("1034"), problem: "PM service A: oil, filters, chassis grease.", kind: "preventive", urgency: "normal", status: "completed", reportedBy: "PM schedule", reportedDaysAgo: 50,
    scheduledDaysAgo: 46, completedDaysAgo: 45, vendor: "Prairie Fleet Leasing shop", odometerMi: 495_300, partsCents: 41_275, laborCents: 31_000, vendorInvoice: "PFL-2231",
  }),
  r({
    unit: trailer("27722"), problem: "Two drive-side tires replaced after a blowout.", kind: "tires", urgency: "urgent", status: "completed", reportedBy: "Driver", reportedDaysAgo: 71,
    scheduledDaysAgo: 71, completedDaysAgo: 70, vendor: "Roadside Tire Co.", partsCents: 78_000, laborCents: 9_000, vendorInvoice: "RT-118804",
  }),
  r({
    unit: truck("1031"), problem: "Alternator not charging; replaced.", kind: "repair", urgency: "normal", status: "completed", reportedBy: "Driver", reportedDaysAgo: 203,
    scheduledDaysAgo: 201, completedDaysAgo: 200, vendor: "Midway Diesel Service", odometerMi: 352_400, partsCents: 52_000, laborCents: 26_000, vendorInvoice: "MDS-7716",
  }),
  r({
    unit: truck("1031"), problem: "Clutch adjustment.", kind: "repair", urgency: "low", status: "completed", reportedBy: "Driver", reportedDaysAgo: 402,
    scheduledDaysAgo: 401, completedDaysAgo: 400, vendor: "Midway Diesel Service", odometerMi: 268_900, partsCents: 0, laborCents: 18_000, vendorInvoice: "MDS-6120",
  }),
  // Stats charts (Phase 6b): completed work spread over the last weeks, trucks and trailers, so the
  // weekly maintenance cost chart has a line of each (none on 1031 or 1036, which the e2e counts on).
  r({
    unit: truck("1035"), problem: "Coolant leak at the upper radiator hose.", kind: "repair", urgency: "normal", status: "completed", reportedBy: "Driver", reportedDaysAgo: 6,
    scheduledDaysAgo: 5, completedDaysAgo: 4, vendor: "Lakeside Truck Center", odometerMi: 96_120, partsCents: 9_850, laborCents: 15_000, vendorInvoice: "LTC-41077",
  }),
  r({
    unit: trailer("27724"), problem: "Marker lights out on the right side; harness repaired.", kind: "repair", urgency: "normal", status: "completed", reportedBy: "Yard check", reportedDaysAgo: 13,
    scheduledDaysAgo: 12, completedDaysAgo: 12, vendor: "Roadside Tire Co.", partsCents: 4_200, laborCents: 12_500, vendorInvoice: "RT-119310",
  }),
  r({
    unit: truck("1038"), problem: "PM service A: oil, filters, chassis grease.", kind: "preventive", urgency: "normal", status: "completed", reportedBy: "PM schedule", reportedDaysAgo: 30,
    scheduledDaysAgo: 28, completedDaysAgo: 27, vendor: "Prairie Fleet Leasing shop", odometerMi: 39_960, partsCents: 38_900, laborCents: 29_000, vendorInvoice: "PFL-2287",
  }),
  r({
    unit: trailer("27725"), problem: "Floor patch behind the landing gear.", kind: "repair", urgency: "low", status: "completed", reportedBy: "Driver", reportedDaysAgo: 40,
    scheduledDaysAgo: 37, completedDaysAgo: 36, vendor: "Midway Diesel Service", partsCents: 21_000, laborCents: 34_000, vendorInvoice: "MDS-7790",
  }),
  r({
    unit: truck("1033"), problem: "Two drive tires replaced, uneven wear.", kind: "tires", urgency: "normal", status: "completed", reportedBy: "Pre-trip inspection", reportedDaysAgo: 62,
    scheduledDaysAgo: 61, completedDaysAgo: 60, vendor: "Roadside Tire Co.", odometerMi: 196_820, partsCents: 96_000, laborCents: 8_000, vendorInvoice: "RT-117420",
  }),
  // ── end Stats charts (Phase 6b) ──
  // Cancelled.
  r({
    unit: truck("1037"), problem: "Cab heater blowing cold.", kind: "repair", urgency: "low", status: "cancelled", reportedBy: "Driver", reportedDaysAgo: 15,
    cancelNote: "A blown fuse; the driver replaced it on the road.",
  }),
];

/** The other room's own repair order: nothing of it may show in Demo Carrier. */
export const OTHER_ROOM_REPAIRS: readonly SeedRepair[] = [
  r({ unit: truck("1042"), problem: "Windshield chip on the driver side.", kind: "other", urgency: "low", status: "reported", reportedBy: "Driver", reportedDaysAgo: 2 }),
];

export const REPAIRS_BY_ROOM: Record<RoomKey, readonly SeedRepair[]> = { demo: DEMO_REPAIRS, other: OTHER_ROOM_REPAIRS };
