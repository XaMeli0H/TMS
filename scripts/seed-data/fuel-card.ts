// A fictional Fleet One transaction report for the demo room (migration
// 0043): a few diesel and DEF lines of the last week, in the report's own
// CSV layout (trailing comma included), so the seed goes through the same
// parser as an upload. Units are printed the way the card report prints them
// ("01031" for truck 1031); unit 2999 is no truck of the room, so its line
// stays open on Accounting › Expenses › Import fuel card. Every stop, invoice,
// card and name is invented. Pure: the seed step and its test import it.
import { addDays } from "@/lib/accounting/dates";

export const FUEL_CARD_SEED_FILE = "fleet-one-demo.csv";
/** The unit label of the open line: no truck of the demo room has it. */
export const FUEL_CARD_SEED_UNMATCHED = "2999";

const HEADER = "Card #,Tran Date,Invoice,Unit,Driver Name,Odometer,Location Name,City,State/ Prov,Fees,Item,Unit Price,Qty,Amt,DB,Currency,";

type Line = { card: string; daysAgo: number; invoice: string; unit: string; driver: string; stop: string; city: string; state: string; fee: string; item: "ULSD" | "DEFD"; price: string; qty: string };

const LINES: readonly Line[] = [
  { card: "90011", daysAgo: 6, invoice: "7700100101", unit: "01031", driver: "Avery Monroe", stop: "Cornfield Fuel Plaza #7", city: "JOLIET", state: "IL", fee: "0.0", item: "ULSD", price: "3.989", qty: "142.30" },
  { card: "90011", daysAgo: 6, invoice: "7700100101", unit: "01031", driver: "Avery Monroe", stop: "Cornfield Fuel Plaza #7", city: "JOLIET", state: "IL", fee: "0.0", item: "DEFD", price: "4.299", qty: "6.20" },
  { card: "90012", daysAgo: 4, invoice: "7700100188", unit: "1033", driver: "Jordan Pike", stop: "Riverbank Diesel #2", city: "CAPE GIRARDEAU", state: "MO", fee: "0.5", item: "ULSD", price: "3.879", qty: "118.75" },
  { card: "90013", daysAgo: 3, invoice: "7700100240", unit: "1035", driver: "Casey Lund", stop: "Twin Silos Travel Stop", city: "DES MOINES", state: "IA", fee: "0.0", item: "ULSD", price: "3.749", qty: "131.10" },
  { card: "90019", daysAgo: 2, invoice: "7700100317", unit: FUEL_CARD_SEED_UNMATCHED, driver: "Riley Shaw", stop: "Cornfield Fuel Plaza #7", city: "JOLIET", state: "IL", fee: "0.0", item: "ULSD", price: "3.989", qty: "96.40" },
];

/** Amt as the report prints it: price × gallons, to the cent. */
const amount = (l: Line) => (Math.round(Number(l.price) * Number(l.qty) * 100) / 100).toFixed(2);

/** The report as the card's site exports it, with days counted back from `today`. */
export function fuelCardSeedReport(today: string): string {
  const rows = LINES.map((l) =>
    [l.card, addDays(today, -l.daysAgo), l.invoice, l.unit, l.driver, "0", l.stop, l.city, l.state, l.fee, l.item, l.price, l.qty, amount(l), "Y", "USD/Gallons", ""].join(","),
  );
  return [HEADER, ...rows].join("\r\n") + "\r\n";
}
