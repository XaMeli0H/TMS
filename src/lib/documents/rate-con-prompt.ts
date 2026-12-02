// What the model is asked when it reads a rate confirmation (group 3, point 3):
// the fixed instruction and the JSON schema of its answer. Every field is
// optional: the model leaves out what is not printed. The answer is checked
// value by value in src/lib/loads/rate-con-draft.ts; nothing here is trusted.

export const RATE_CON_INSTRUCTION = [
  "This is a rate confirmation from a freight broker to a trucking carrier.",
  "Extract only what is printed on it. Leave a field out when it is not printed. Never guess or compute a value.",
  "broker_name and broker_mc are the broker's (the party paying the carrier), not the carrier's, shipper's or consignee's.",
  "load_number is the broker's load or order number.",
  "total_rate and rate_lines amounts are US dollars as plain numbers (2450.00). Use kind linehaul, fuel_surcharge or other; give other lines a description (for example Lumper, Detention, Layover, TONU, Extra stop or Tarping).",
  "List the stops in the order the truck visits them. type is pickup or delivery.",
  "date is MM/DD/YYYY. start_time and end_time are 12-hour times like 8:00 AM. A single appointment time goes in start_time; a window goes in start_time and end_time.",
  "fcfs is true only when the stop says FCFS, first come first served, or open hours.",
  "state is the two-letter US state code. zip is the 5-digit ZIP code.",
].join("\n");

const text = { type: "string" } as const;

/** The answer's JSON schema (structured outputs). */
export const RATE_CON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    broker_name: text,
    broker_mc: text,
    load_number: text,
    commodity: text,
    weight_lb: { type: "number" },
    total_rate: { type: "number" },
    rate_lines: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          kind: { type: "string", enum: ["linehaul", "fuel_surcharge", "other"] },
          amount: { type: "number" },
          description: text,
        },
      },
    },
    stops: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          type: { type: "string", enum: ["pickup", "delivery"] },
          company: text,
          address: text,
          city: text,
          state: text,
          zip: text,
          date: text,
          start_time: text,
          end_time: text,
          fcfs: { type: "boolean" },
          reference: text,
          notes: text,
        },
      },
    },
  },
} as const;
