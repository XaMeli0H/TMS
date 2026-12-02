import { readFileSync } from "node:fs";

// Final review, C1: the card, the edit form, Duplicate, the trip panel and the
// live ETA read stops through load_stop_list; without fcfs there every save of
// a load would turn its FCFS stops into appointments.
describe("load_stop_list", () => {
  it("has the fcfs column (0046)", () => {
    const sql = readFileSync("supabase/migrations/20261202100000_0046_trips_rate_con.sql", "utf8");
    const view = /create or replace view public\.load_stop_list with \(security_invoker = false, security_barrier = true\) as([\s\S]*?);/.exec(sql)?.[1] ?? "";
    expect(view).toMatch(/p\.is_banned as place_is_banned,\s+s\.fcfs\s+from public\.load_stops s/);
    expect(view).toContain("where s.organization_id in (select public.module_org_ids('loads'))");
  });
});
