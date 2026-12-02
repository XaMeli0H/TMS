import type { Metadata } from "next";
import Link from "next/link";
import { DataGrid } from "@/components/grid/data-grid";
import { ArchiveRoomButton, CreateRoomForm, EditRoomForm, EnterRoomButton } from "@/components/platform/room-form";
import { DetailPanel, MissingRecordPanel } from "@/components/shell/detail-panel";
import { TopBar } from "@/components/shell/top-bar";
import { buttonClass } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Pill } from "@/components/ui/pill";
import { StatusDot } from "@/components/ui/status-dot";
import { requirePlatform } from "@/lib/auth/guards";
import { formatCsvDateTime } from "@/lib/format/datetime";
import { loadTablePrefs, loadTableSettings } from "@/lib/grid/prefs";
import { gridHref, parseGridState } from "@/lib/grid/url-state";
import type { ColumnDef } from "@/lib/grid/types";
import { getRoom, listRooms, roomTabCounts, type RoomDetail } from "@/lib/platform/room-queries";
import { moduleLabel, ROOM_STATUS_LABEL, roomNameKey, ROOMS_SCHEMA, roomTwinLine, sharedRoomNames, SWITCHABLE_MODULES, timezoneLabel, type RoomRow } from "@/lib/platform/rooms";
import { withParams } from "@/lib/shell/params";

export const metadata: Metadata = { title: "Rooms · Platform · TMS" };

const PATH = "/platform/rooms";

function day(iso: string, tz: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric", year: "numeric" }).format(new Date(iso));
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * `displayTz`: the reader's zone for the shown day; the CSV keeps `tz` (the active room's zone, as before).
 * `shared`: name keys two listed rooms share (an owner may rename into another room's name, decision 9):
 * those rows add the time zone and creation day under the name.
 */
/** Phone card (docs/mobile.md): the name and status, then "Central · 5 members · 11 of 11 modules". */
function columns(tz: string, displayTz: string, shared: Set<string>): ColumnDef<RoomRow>[] {
  return [
    {
      key: "name",
      header: "Name",
      width: 220,
      sortable: true,
      hideable: false,
      cell: (r) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-semibold">{r.name}</span>
          {shared.has(roomNameKey(r.name)) ? <span className="truncate text-secondary text-muted">{roomTwinLine(r)}</span> : null}
        </span>
      ),
      csv: (r) => r.name,
    },
    { key: "timezone", header: "Time zone", width: 130, sortable: true, phone: "secondary", cell: (r) => timezoneLabel(r.timezone), csv: (r) => r.timezone },
    { key: "members", header: "Members", width: 100, align: "right", sortable: true, phone: "secondary", phoneCell: (r) => `${r.memberCount} ${r.memberCount === 1 ? "member" : "members"}`, cell: (r) => String(r.memberCount), csv: (r) => String(r.memberCount) },
    { key: "modules", header: "Modules", width: 110, align: "right", sortable: true, phone: "secondary", phoneCell: (r) => `${r.moduleCount} of ${SWITCHABLE_MODULES.length} modules`, cell: (r) => `${r.moduleCount} of ${SWITCHABLE_MODULES.length}`, csv: (r) => String(r.moduleCount) },
    { key: "created", header: "Created", width: 130, sortable: true, cell: (r) => day(r.createdAt, displayTz), csv: (r) => formatCsvDateTime(r.createdAt, tz) },
    {
      key: "status",
      header: "Status",
      width: 110,
      cell: (r) => (
        <span className="flex items-center gap-[7px]">
          <StatusDot tone={r.status === "active" ? "ok" : "idle"} />
          {ROOM_STATUS_LABEL[r.status]}
        </span>
      ),
      csv: (r) => ROOM_STATUS_LABEL[r.status],
    },
  ];
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 text-label uppercase tracking-[.07em] text-muted">{title}</div>
      {children}
    </div>
  );
}

function RoomPanel({ room, tz, closeHref }: { room: RoomDetail; tz: string; closeHref: string }) {
  const archived = room.archived_at !== null;
  const enabled = SWITCHABLE_MODULES.filter((k) => room.enabled_modules.includes(k));
  return (
    <DetailPanel
      key={room.id}
      title={
        <>
          <span className="min-w-0 truncate">{room.name}</span>
          <Pill tone={archived ? "neutral" : "ok"}>{archived ? "Archived" : "Active"}</Pill>
        </>
      }
      closeHref={closeHref}
    >
      <div className="text-text2">
        <div>
          {timezoneLabel(room.timezone)} ({room.timezone})
        </div>
        <div>
          {plural(room.memberCount, "active member", "active members")} · {plural(room.ownerCount, "owner", "owners")} · created {day(room.created_at, tz)}
        </div>
        {archived && room.archived_at ? <div>Archived {day(room.archived_at, tz)}</div> : null}
      </div>
      {room.ownerCount === 0 && !archived ? (
        <p className="m-0 rounded-control bg-hover px-2.5 py-2 text-text2">No owner yet. Enter the room and invite one from its team page.</p>
      ) : null}
      {!archived ? (
        <Section title="Enter">
          <EnterRoomButton roomId={room.id} />
        </Section>
      ) : null}
      <Section title="Edit">
        <EditRoomForm
          key={room.id}
          room={{ id: room.id, name: room.name, timezone: room.timezone, enabledModules: enabled, updatedAt: room.updated_at }}
        />
      </Section>
      <Section title={archived ? "Restore" : "Archive"}>
        {archived ? <p className="m-0 mb-1.5 text-text2">Its members get the room back as it was.</p> : null}
        <ArchiveRoomButton key={`${room.id}-${archived}`} roomId={room.id} archived={archived} name={room.name} />
      </Section>
      <p className="m-0 text-secondary text-muted">
        {enabled.length > 0 ? `On: ${enabled.map(moduleLabel).join(", ")}.` : "No modules are on."}
      </p>
    </DetailPanel>
  );
}

/** Every room of the platform (spec 5.3): platform admins only. */
export default async function RoomsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePlatform({ page: true });
  const sp = await searchParams;
  const state = parseGridState(sp, ROOMS_SCHEMA);
  const tz = s.timezone;

  const settings = await loadTableSettings("platform-rooms");
  const [list, counts, prefs, open] = await Promise.all([listRooms(state, settings.pageSize), roomTabCounts(), loadTablePrefs("platform-rooms"), state.id ? getRoom(state.id) : Promise.resolve(null)]);

  const listHref = gridHref(PATH, ROOMS_SCHEMA, state, {});
  const closePanelHref = gridHref(PATH, ROOMS_SCHEMA, state, { id: null });
  const newHref = withParams(PATH, new URLSearchParams(closePanelHref.split("?")[1] ?? ""), { new: "1" });
  const createOpen = sp.new === "1";
  const archivedTab = state.tab === "archived";

  return (
    <>
      <TopBar
        title="Rooms"
        action={
          <Link href={newHref} scroll={false} className={buttonClass("primary")}>
            New room
          </Link>
        }
      />
      <div className="flex min-h-0 flex-1">
        <DataGrid
          tableKey="platform-rooms"
          pathname={PATH}
          schema={ROOMS_SCHEMA}
          searchParams={sp}
          state={{ ...state, page: list.page }}
          columns={columns(tz, s.displayTimezone, sharedRoomNames(list.rows))}
          rows={list.rows}
          total={list.total}
          tabs={[
            { key: "active", label: "Active", count: counts.active },
            { key: "archived", label: "Archived", count: counts.archived },
          ]}
          prefs={prefs}
          pageSize={settings.pageSize}
          empty={
            archivedTab ? (
              <EmptyState title="No archived rooms" body="Rooms you archive appear here and can be restored." />
            ) : (
              <EmptyState
                title="No rooms yet"
                body="Create a room for each company that uses the system."
                action={
                  <Link href={newHref} scroll={false} className={buttonClass("primary")}>
                    New room
                  </Link>
                }
              />
            )
          }
        />
        {open ? <RoomPanel room={open} tz={s.displayTimezone} closeHref={closePanelHref} /> : state.id ? <MissingRecordPanel closeHref={closePanelHref} /> : null}
      </div>
      {createOpen ? (
        <Dialog open title="New room" closeHref={listHref} width="lg">
          <CreateRoomForm closeHref={listHref} roomsPath={PATH} />
        </Dialog>
      ) : null}
    </>
  );
}
