// Final review A-I1: every form that changes room data posts the room the
// screen was rendered for, and every argument-only room action receives it.
// The shared shells (EntityForm, LoadFormIds) add the field themselves; the
// hand-written forms and the buttons are checked one by one.
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

const { calls, record } = vi.hoisted(() => {
  const calls: Record<string, unknown[][]> = {};
  const record =
    (name: string) =>
    async (...a: unknown[]) => {
      (calls[name] ??= []).push(a);
      return name === "regenerateInviteLink" ? { inviteLink: "https://x.test/l" } : name === "syncTelematicsNow" ? { error: "telematics_cooldown" } : {};
    };
  return { calls, record };
});

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }), unstable_rethrow: () => undefined }));
vi.mock("@/lib/actions/team", () => ({ inviteMember: vi.fn(), updateMember: vi.fn(), setMemberActive: record("setMemberActive"), regenerateInviteLink: record("regenerateInviteLink") }));
vi.mock("@/lib/actions/equipment", () => ({ assignEquipment: vi.fn(), releaseEquipment: record("releaseEquipment") }));
vi.mock("@/lib/actions/telematics", () => ({
  saveTelematicsConnection: vi.fn(),
  removeTelematicsToken: vi.fn(),
  setTruckExternalId: vi.fn(),
  testTelematicsConnection: record("testTelematicsConnection"),
  syncTelematicsNow: record("syncTelematicsNow"),
}));
vi.mock("@/lib/actions/organization", () => ({ updateOrganization: vi.fn() }));

import { CompanyForm } from "@/app/(app)/settings/company/company-form";
import { AssignDialog } from "@/components/equipment/assign-dialog";
import { ReleaseButton } from "@/components/equipment/release-button";
import { LoadFormIds } from "@/components/loads/form-state";
import { EntityForm } from "@/components/masterdata/entity-form";
import { InviteLink, NewLinkButton } from "@/components/team/invite-link";
import { ActiveToggle, InviteForm, MemberForm } from "@/components/team/member-form";
import { ConnectionForm } from "@/components/telematics/connection-form";
import { SyncStatus } from "@/components/telematics/sync-status";
import { TestResult } from "@/components/telematics/test-result";
import { VehicleIdForm } from "@/components/telematics/vehicle-id-form";
import { MODULES, type ModuleKey } from "@/lib/rights/modules";
import type { LevelChoice } from "@/lib/team/rules";
import { RoomIdField, RoomScope, useRoomId } from "./room-scope";

const ROOM = "11111111-1111-4111-8111-111111111111";
const inRoom = (node: ReactNode) => render(<RoomScope roomId={ROOM}>{node}</RoomScope>);
const posted = (form: Element | null) => new FormData(form as HTMLFormElement).get("room_id");
const rows = MODULES.map((m) => ({ key: m.key, label: m.label }));
const allowed = Object.fromEntries(MODULES.map((m) => [m.key, { none: true, view: true, edit: true }])) as Record<ModuleKey, Record<LevelChoice, boolean>>;

beforeAll(() => {
  // jsdom has no <dialog> methods.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});

beforeEach(() => {
  for (const k of Object.keys(calls)) delete calls[k];
});

describe("RoomScope", () => {
  it("gives the room to the field and the hook; outside a scope both are empty (the server refuses that)", () => {
    function Show() {
      return <span data-testid="hook">{useRoomId() || "(none)"}</span>;
    }
    const { container, unmount } = inRoom(
      <form>
        <RoomIdField />
        <Show />
      </form>,
    );
    expect(posted(container.querySelector("form"))).toBe(ROOM);
    expect(screen.getByTestId("hook").textContent).toBe(ROOM);
    unmount();
    const bare = render(
      <form>
        <RoomIdField />
        <Show />
      </form>,
    );
    expect(posted(bare.container.querySelector("form"))).toBe("");
    expect(screen.getByTestId("hook").textContent).toBe("(none)");
  });
});

describe("the shared shells post the room", () => {
  it("EntityForm (every master-data form and the load form)", () => {
    inRoom(
      <EntityForm action={async () => ({})} title="New truck" closeHref="/trucks" returnTo="/trucks">
        {() => <input name="unit_number" defaultValue="1041" />}
      </EntityForm>,
    );
    expect(posted(screen.getByRole("button", { name: "Save" }).closest("form"))).toBe(ROOM);
  });

  it("LoadFormIds (assign, step, step back, cancel, billing)", () => {
    const { container } = inRoom(
      <form>
        <LoadFormIds loadId="L" version="v" returnTo="/loads" />
      </form>,
    );
    expect(posted(container.querySelector("form"))).toBe(ROOM);
  });
});

describe("the hand-written forms post the room", () => {
  it("company settings", () => {
    const { container } = inRoom(<CompanyForm name="Demo" timezone="America/Chicago" updatedAt="v" readOnly={false} />);
    expect(posted(container.querySelector("form"))).toBe(ROOM);
  });

  it("invite and member forms", () => {
    const invite = inRoom(<InviteForm rows={rows} allowed={allowed} closeHref="/settings/team" platform={false} ownerAllowed />);
    expect(posted(invite.container.querySelector("form"))).toBe(ROOM);
    invite.unmount();
    const member = inRoom(
      <MemberForm member={{ id: "m1", title: null, isOwner: false, moduleAccess: {}, updatedAt: "v" }} rows={rows} allowed={allowed} ownerChoice="edit" self={false} locked={null} closeHref="/settings/team" />,
    );
    expect(posted(member.container.querySelector("form"))).toBe(ROOM);
  });

  it("the telematics connection, Remove token, vehicle id and Test forms", () => {
    const conn = inRoom(<ConnectionForm provider="samsara" region="us" isEnabled version="v" hasToken canEdit />);
    const forms = conn.container.querySelectorAll("form");
    expect(forms.length).toBe(2);
    for (const f of forms) expect(posted(f)).toBe(ROOM);
    conn.unmount();
    const vid = inRoom(<VehicleIdForm truckId="t1" unit="1041" externalId={null} updatedAt="v" />);
    expect(posted(vid.container.querySelector("form"))).toBe(ROOM);
    vid.unmount();
    const test = inRoom(<TestResult canEdit hasConnection tz="America/Chicago" />);
    expect(posted(test.container.querySelector("form"))).toBe(ROOM);
  });

  it("the equipment assign dialog", () => {
    inRoom(<AssignDialog driverId="d1" driverName="Ray Okafor" type="truck" options={[]} closeHref="/drivers" />);
    expect(posted(screen.getByRole("button", { name: /assign/i }).closest("form"))).toBe(ROOM);
  });
});

describe("argument-only actions receive the room", () => {
  it("Release, Deactivate, New invite link, Test and Sync now", async () => {
    inRoom(
      <>
        <ReleaseButton assignmentId="a1" label="Release truck 1041" />
        <ActiveToggle memberId="m1" active={false} name="Ray" />
        <NewLinkButton memberId="m2" label="New invite link" voids={false} name="Ann" />
        <TestResult canEdit hasConnection tz="America/Chicago" />
        <SyncStatus tone="ok" text="Synced" canEdit />
      </>,
    );
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Release truck 1041" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Activate" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "New invite link" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Test connection" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Sync now" })));
    expect(calls.releaseEquipment).toEqual([[ROOM, "a1"]]);
    expect(calls.setMemberActive).toEqual([[ROOM, "m1", true]]);
    expect(calls.regenerateInviteLink).toEqual([[ROOM, "m2"]]);
    expect(calls.testTelematicsConnection).toEqual([[ROOM]]);
    expect(calls.syncTelematicsNow).toEqual([[ROOM]]);
    // InviteLink is the result view; it posts nothing.
    expect(InviteLink).toBeTypeOf("function");
  });
});
