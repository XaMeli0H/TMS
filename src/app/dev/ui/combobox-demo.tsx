"use client";

import { useState, type ReactNode } from "react";
import { Combobox, type ComboOption } from "@/components/ui/combobox";
import { searchLoadCustomers, searchLoadPlaces } from "@/lib/actions/load-pickers";
import { filterOptions, unitOption } from "@/lib/loads/pickers";

// Fictional demo data for the gallery.
const TRUCKS: ComboOption[] = [
  unitOption({ id: "t1", unit_number: "1041", holder_name: "Marcus Hill" }),
  unitOption({ id: "t2", unit_number: "1042", holder_name: null }),
  unitOption({ id: "t3", unit_number: "1033", holder_name: "Dana Ortiz" }),
  ...Array.from({ length: 30 }, (_, i) => unitOption({ id: `t${i + 10}`, unit_number: String(2000 + i), holder_name: null })),
];

const PLACES: ComboOption[] = [
  { value: "p1", label: "Midwest Cold Storage", detail: "Joliet, IL 60431" },
  { value: "p2", label: "Lakeside Foods DC", detail: "Chicago, IL 60607 · banned", tone: "bad" },
  { value: "p3", label: "Prairie Grain Terminal", detail: "Peoria, IL 61602" },
  { value: "p4", label: "Gateway Cross-Dock", detail: "St. Louis, MO 63110" },
];

/** A fake server: answers after 300–900 ms, sometimes out of order; "fail" fails. */
async function fakeSearch(q: string): Promise<ComboOption[]> {
  await new Promise((r) => setTimeout(r, 300 + Math.random() * 600));
  if (q.toLowerCase().includes("fail")) throw new Error("search_failed");
  return filterOptions(PLACES, q);
}

/** A form around the pickers that shows what it posts. */
function DemoForm({ children }: { children: ReactNode }) {
  const [posted, setPosted] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        setPosted(JSON.stringify(Object.fromEntries(data.entries())));
      }}
    >
      {children}
      <div className="flex items-center gap-2">
        <button type="submit" className="w-fit rounded-control border border-line px-2.5 py-1 text-text2 hover:bg-hover">
          Post
        </button>
        <code className="text-secondary text-muted">{posted ?? "Nothing posted yet"}</code>
      </div>
    </form>
  );
}

export function ComboboxDemo({ theme }: { theme: "light" | "dark" }) {
  return (
    <DemoForm>
      <div className="grid grid-cols-2 gap-3">
        <Combobox name={`truck-${theme}`} label="Truck" value={TRUCKS[0]} options={TRUCKS} placeholder="Unit number or driver" />
        <Combobox name={`place-${theme}`} label="Pickup place (async)" value={null} search={fakeSearch} placeholder="Name, city or ZIP" />
        <Combobox name={`err-${theme}`} label="Trailer" value={null} options={TRUCKS} error="Required." />
        <Combobox name={`dis-${theme}`} label="Disabled" value={TRUCKS[1]} options={TRUCKS} disabled />
      </div>
    </DemoForm>
  );
}

/** The real search actions (needs a signed-in user with loads: edit in the active room). */
export function LiveComboboxDemo() {
  return (
    <DemoForm>
      <div className="grid grid-cols-2 gap-3">
        <Combobox name="live-customer" label="Customer (live)" value={null} search={searchLoadCustomers} placeholder="Name or MC number" />
        <Combobox name="live-place" label="Place (live)" value={null} search={searchLoadPlaces} placeholder="Name, city or ZIP" />
      </div>
    </DemoForm>
  );
}

/** The bottom of a dialog: the popup must not be clipped and must stay in the viewport. */
export function DialogComboboxDemo() {
  return (
    <DemoForm>
      <Combobox name="dialog-truck" label="Truck" value={null} options={TRUCKS} />
      <Combobox name="dialog-place" label="Delivery place" value={null} search={fakeSearch} />
    </DemoForm>
  );
}
