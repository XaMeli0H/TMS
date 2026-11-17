// The columns of Import › Loads (history) (docs/superpowers/specs/2026-11-18-import-load-history-design.md):
// how a header names each field (label, technical key, synonyms), and the
// kind the downloaded file formats it with. Pure data; history.ts reads the
// cells. Kept apart from fields.ts, whose SectionDef is the master data's
// (match, fill, update), which history does not do.
import type { ImportField } from "./fields";

export const HISTORY_STATUS_OPTIONS = [
  { value: "delivered", label: "Delivered" },
  { value: "cancelled", label: "Cancelled" },
] as const;

export const HISTORY_FIELDS: readonly ImportField[] = [
  {
    key: "old_load_number",
    label: "Old load number",
    kind: "code",
    synonyms: ["Load #", "Load number", "Load no", "Load ID", "Old load #", "Previous load number", "Pro", "Pro #", "Pro number", "Order #", "Order number", "Trip #", "Trip number", "Reference number"],
    width: 16,
  },
  { key: "customer", label: "Customer", kind: "text", synonyms: ["Customer name", "Broker", "Broker name", "Bill to", "Billed to", "Client"], width: 26 },
  { key: "customer_ref", label: "Customer reference", kind: "text", synonyms: ["Customer ref", "Customer ref #", "Reference", "Ref", "Ref #", "PO", "PO #", "PO number", "Broker load #", "Broker reference"], width: 18 },
  { key: "pickup_city", label: "Pickup city", kind: "text", synonyms: ["Origin city", "Shipper city", "From city", "Origin"], width: 16 },
  { key: "pickup_state", label: "Pickup state", kind: "state", synonyms: ["Origin state", "Shipper state", "From state", "Origin st", "Pickup st"], width: 11 },
  { key: "pickup_date", label: "Pickup date", kind: "date", synonyms: ["Pickup", "Pick up date", "Pickup date and time", "Ship date", "Shipped", "Origin date", "Loaded date"], width: 16 },
  { key: "delivery_city", label: "Delivery city", kind: "text", synonyms: ["Destination city", "Consignee city", "Receiver city", "To city", "Destination", "Drop city"], width: 16 },
  { key: "delivery_state", label: "Delivery state", kind: "state", synonyms: ["Destination state", "Consignee state", "Receiver state", "To state", "Destination st", "Delivery st", "Drop state"], width: 11 },
  { key: "delivery_date", label: "Delivery date", kind: "date", synonyms: ["Delivery", "Delivered", "Delivered date", "Delivery date and time", "Drop date", "Destination date"], width: 16 },
  { key: "linehaul", label: "Linehaul", kind: "decimal", synonyms: ["Linehaul $", "Line haul", "Rate", "Linehaul rate", "Freight", "Freight charge"], width: 12, example: "2450.00" },
  { key: "fuel_surcharge", label: "Fuel surcharge", kind: "decimal", synonyms: ["FSC", "Fuel", "Fuel surcharge $", "Fuel charge"], width: 12, example: "310.00" },
  { key: "other_charges", label: "Other charges", kind: "decimal", synonyms: ["Accessorials", "Accessorial", "Other", "Extras", "Additional charges"], width: 12, example: "75.00" },
  { key: "loaded_miles", label: "Loaded miles", kind: "miles", synonyms: ["Miles", "Loaded mi", "Loaded", "Trip miles", "Total miles"], width: 12 },
  { key: "empty_miles", label: "Empty miles", kind: "miles", synonyms: ["Empty mi", "Deadhead", "Deadhead miles", "DH miles", "Empty"], width: 12 },
  { key: "driver", label: "Driver", kind: "text", synonyms: ["Driver name", "Driver 1", "Primary driver"], width: 20 },
  { key: "truck", label: "Truck", kind: "code", synonyms: ["Truck #", "Truck number", "Tractor", "Tractor #", "Tractor number", "Power unit", "Unit", "Unit #"], width: 10 },
  { key: "trailer", label: "Trailer", kind: "code", synonyms: ["Trailer #", "Trailer number"], width: 10 },
  { key: "status", label: "Status", kind: "enum", options: HISTORY_STATUS_OPTIONS, synonyms: ["Load status"], width: 12 },
];

/** Columns a file needs before its headers can name this section. */
export const HISTORY_REQUIRED_COLUMNS = ["old_load_number", "customer", "pickup_date", "delivery_date"] as const;

export const HISTORY_SHEET = "Loads history";
