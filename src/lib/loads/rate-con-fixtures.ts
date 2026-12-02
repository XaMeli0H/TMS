// Recorded model answers for the rate confirmation tests (fictional brokers and places).

/** A clean two-stop answer. */
export const CLEAN = {
  broker_name: "Northwind Freight LLC",
  broker_mc: "MC 123456",
  load_number: "NW-55012",
  commodity: "Paper rolls",
  weight_lb: 41000,
  total_rate: 2760,
  rate_lines: [
    { kind: "linehaul", amount: 2450 },
    { kind: "fuel_surcharge", amount: 310 },
  ],
  stops: [
    { type: "pickup", company: "Lone Star Paper", address: "4500 Amon Carter Blvd", city: "Fort Worth", state: "TX", zip: "76155", date: "12/08/2026", start_time: "8:00 AM", end_time: "10:00 AM", reference: "PU-881" },
    { type: "delivery", company: "Peach Box Co", address: "12 Industrial Pkwy", city: "Atlanta", state: "GA", zip: "30318-2211", date: "12/10/2026", start_time: "1:30 PM", notes: "Dock 4" },
  ],
};

/** FCFS pickup and a lumper line. */
export const FCFS_LUMPER = {
  broker_name: "Acme Logistics",
  load_number: "A-77",
  total_rate: 1800,
  rate_lines: [
    { kind: "linehaul", amount: 1650 },
    { kind: "other", amount: 150, description: "Lumper" },
  ],
  stops: [
    { type: "pickup", address: "100 Main St", city: "Dallas", state: "TX", zip: "75201", date: "12/09/2026", start_time: "7:00 AM", end_time: "3:00 PM", fcfs: true },
    { type: "delivery", address: "9 Harbor Rd", city: "Houston", state: "TX", zip: "77001", date: "12/10/2026" },
  ],
};

/** Values that must be dropped. */
export const JUNK = {
  broker_name: "Northwind Freight, Inc.",
  weight_lb: 900000,
  rate_lines: [
    { kind: "linehaul", amount: 1200 },
    { kind: "fuel_surcharge", amount: -5 },
  ],
  stops: [
    { type: "pickup", address: "5 Elm St", city: "Tyler", state: "Texas", zip: "7701", date: "13/40/2026", start_time: "8:00 AM" },
    { type: "delivery", address: "6 Oak St", city: "Waco", state: "TX", zip: "76701", date: "12/12/2026", start_time: "25:00 PM" },
  ],
};
