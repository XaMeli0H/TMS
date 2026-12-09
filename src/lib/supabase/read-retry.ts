/**
 * One more try when the API gateway fails a read-only database function.
 *
 * The gateway keeps idle connections to the database API open longer than the
 * database API itself does. A call that lands on a connection at the moment it
 * is closed comes back as 502 "An invalid response was received from the
 * upstream server". The gateway repeats such a GET on its own, but not a POST,
 * and supabase-js calls every function with POST. So the same page sometimes
 * failed with "Something went wrong" (dispatcher_options, audit_entity_feed,
 * stats_maintenance, team_auth_directory, platform_room_list).
 *
 * Only functions the database itself keeps from writing (declared stable or
 * immutable; read-retry.test.ts checks every name against the migrations) are
 * repeated, and only once: repeating a call that may have changed data could
 * change it twice.
 */
export const READ_ONLY_RPCS: ReadonlySet<string> = new Set([
  "audit_entity_feed",
  "company_files_usage",
  "customer_stats",
  "dispatcher_options",
  "dispatcher_summary",
  "driver_escrow_balance",
  "equipment_assignment_labels",
  "expense_load_lookup",
  "expense_options",
  "get_platform_secret",
  "get_room_secret",
  "has_platform_secret",
  "has_room_secret",
  "invite_account_state",
  "invite_enroll_check",
  "invite_link_grant_holds",
  "load_filter_customers",
  "load_form_options",
  "load_places_by_id",
  "load_profit",
  "payroll_load_options",
  "payroll_unsettled",
  "platform_room_list",
  "repair_unit_options",
  "report_breakdown",
  "report_dispatcher_money",
  "report_summary",
  "report_trend",
  "report_truck_costs",
  "room_live_owner_count",
  "safety_crew_options",
  "search_load_customers",
  "search_load_places",
  "stats_delivering_fuel",
  "stats_entered",
  "stats_expenses",
  "stats_expenses_monthly",
  "stats_fleet_ownership",
  "stats_maintenance",
  "stats_moved",
  "stats_sales",
  "stats_trucks_by_hour",
  "stats_weekly",
  "team_auth_directory",
  "telematics_enabled_rooms",
  "trip_last_drop",
  "upload_link_resolve",
]);

type Fetch = typeof fetch;

function readOnlyRpc(input: Parameters<Fetch>[0]): boolean {
  const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const match = /\/rest\/v1\/rpc\/([a-z_0-9]+)(?:[?#]|$)/i.exec(href);
  return match !== null && READ_ONLY_RPCS.has(match[1].toLowerCase());
}

/** Wraps fetch for a Supabase client: a read-only function failed by the gateway (502) is asked once more. */
export function withReadRetry(inner: Fetch = fetch): Fetch {
  return async (input, init) => {
    const res = await inner(input, init);
    if (res.status !== 502 || !readOnlyRpc(input) || init?.signal?.aborted) return res;
    await res.body?.cancel();
    return inner(input, init);
  };
}
