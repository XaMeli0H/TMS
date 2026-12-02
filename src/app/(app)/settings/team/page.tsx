import type { Metadata } from "next";
import Link from "next/link";
import { DataGrid } from "@/components/grid/data-grid";
import { DetailPanel, MissingRecordPanel } from "@/components/shell/detail-panel";
import { NewLinkButton } from "@/components/team/invite-link";
import { Commission, type CommissionTerms } from "@/components/team/commission-form";
import { ActiveToggle, InviteForm, MemberForm } from "@/components/team/member-form";
import type { MatrixRow } from "@/components/team/rights-matrix";
import { buttonClass } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Pill } from "@/components/ui/pill";
import { StatusDot, type StatusTone } from "@/components/ui/status-dot";
import { requireModule } from "@/lib/auth/guards";
import { emailConfigured } from "@/lib/email/send";
import { hasModuleAccess, type OrgSessionContext } from "@/lib/auth/session";
import { formatCsvDateTime, formatDayTime, todayIn } from "@/lib/format/datetime";
import { loadTablePrefs, loadTableSettings } from "@/lib/grid/prefs";
import { pageRange } from "@/lib/grid/query";
import { gridHref, parseGridState } from "@/lib/grid/url-state";
import type { ColumnDef } from "@/lib/grid/types";
import { MODULES, rightsHint } from "@/lib/rights/modules";
import { withParams } from "@/lib/shell/params";
import { loadCommissionTerms, loadTeam } from "@/lib/team/queries";
import { DELIVERY_LABEL } from "@/lib/team/invitation-policy";
import { relinkDecision, type ActorKind } from "@/lib/team/invite-policy";
import { allowedLevels, canGrantOwner, canIssueLink, memberActions, PLATFORM_ACTOR, rightsLabel, rightsSummary, type MemberRights } from "@/lib/team/rules";
import { memberSignInAt, signInBeforeJoining, STATUS_LABEL, TEAM_FILTERS, TEAM_SCHEMA, viewTeam, type MemberStatus, type TeamMember } from "@/lib/team/view";

export const metadata: Metadata = { title: "Team · Settings · TMS" };

const PATH = "/settings/team";
const TONE: Record<MemberStatus, StatusTone> = { active: "ok", invited: "blue", deactivated: "idle" };

function lastSignIn(iso: string | null, tz: string): string {
  if (!iso) return "Never";
  return formatDayTime(iso, tz);
}

/** `displayTz`: the reader's zone for the shown sign-in time; the CSV keeps the room's `tz` (an export does not depend on who downloads it). */
function columns(tz: string, displayTz: string): ColumnDef<TeamMember>[] {
  return [
    { key: "name", header: "Name", width: 180, sortable: true, hideable: false, cell: (m) => <span className="font-semibold">{m.name || m.email}</span>, csv: (m) => m.name },
    { key: "email", header: "Email", width: 220, sortable: true, cell: (m) => m.email, csv: (m) => m.email },
    { key: "title", header: "Title", width: 150, sortable: true, cell: (m) => m.title ?? "", csv: (m) => m.title ?? "" },
    { key: "rights", header: "Rights", width: 260, cell: (m) => rightsSummary({ is_owner: m.isOwner, module_access: m.moduleAccess }), csv: (m) => rightsSummary({ is_owner: m.isOwner, module_access: m.moduleAccess }) },
    {
      key: "status",
      header: "Status",
      width: 120,
      sortable: true,
      cell: (m) => (
        <span className="flex items-center gap-[7px]">
          <StatusDot tone={TONE[m.status]} />
          {STATUS_LABEL[m.status]}
        </span>
      ),
      csv: (m) => STATUS_LABEL[m.status],
    },
    {
      key: "last_sign_in",
      header: "Last sign-in",
      width: 160,
      sortable: true,
      // No value until the invite is finished (R-10).
      cell: (m) => (m.status === "invited" || signInBeforeJoining(m) ? "—" : lastSignIn(memberSignInAt(m), displayTz)),
      csv: (m) => {
        const at = memberSignInAt(m);
        return at ? formatCsvDateTime(at, tz) : "";
      },
    },
  ];
}

/** The rights the screen judges the viewer by (the actions use the same rule): a platform admin has full rights. */
function viewerRights(s: OrgSessionContext): MemberRights {
  if (s.isPlatformAdmin) return { ...PLATFORM_ACTOR, id: s.member?.id ?? PLATFORM_ACTOR.id };
  return s.member ?? { ...PLATFORM_ACTOR, is_owner: false, is_active: false };
}

function matrixRows(enabled: readonly string[]): MatrixRow[] {
  return MODULES.map((m) => ({ key: m.key, label: rightsLabel(m.key), hint: rightsHint(m, enabled), off: m.key !== "admin" && !enabled.includes(m.key) }));
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 text-label uppercase tracking-[.07em] text-muted">{title}</div>
      {children}
    </div>
  );
}

/**
 * "New invite link" shows exactly when regenerateInviteLink would succeed: the
 * same rules (canIssueLink) and the same relinkDecision the server runs.
 */
function canRelink(viewer: MemberRights, kind: ActorKind, m: TeamMember, room: string): boolean {
  const target = { id: m.id, is_owner: m.isOwner, is_active: m.isActive, module_access: m.moduleAccess };
  return canIssueLink(viewer, target).ok && relinkDecision({ account: m.account, room, actor: kind, memberActive: m.isActive }).ok;
}

function MemberPanel({
  m,
  tz,
  closeHref,
  editHref,
  canEdit,
  viewer,
  relink,
  relinkVoids,
  commission,
  today,
}: {
  /** The commission terms; null for an invitation. */
  commission: CommissionTerms[] | null;
  today: string;
  m: TeamMember;
  tz: string;
  closeHref: string;
  editHref: string;
  canEdit: boolean;
  viewer: MemberRights;
  relink: boolean;
  /** The button voids credentials (platform admin): it asks for confirmation first. The same viewer also gets "Show link" when an email fails. */
  relinkVoids: boolean;
}) {
  const granted = MODULES.filter((d) => m.moduleAccess[d.key]);
  // Only what the rules would let the viewer do (m9): no Deactivate or Edit on an owner's row for a non-owner.
  const offer = memberActions(viewer, { id: m.id, is_owner: m.isOwner, is_active: m.isActive, module_access: m.moduleAccess });
  return (
    <DetailPanel
      key={m.id}
      title={
        <>
          <span className="min-w-0 truncate">{m.name || m.email}</span>
          <Pill tone={m.status === "active" ? "ok" : "neutral"}>{STATUS_LABEL[m.status]}</Pill>
        </>
      }
      closeHref={closeHref}
    >
      <div>
        <div className="text-text">{m.email}</div>
        <div className="text-secondary text-muted">{[m.title, m.isOwner ? "Owner" : null].filter(Boolean).join(" · ") || "No title"}</div>
      </div>
      <Section title="Rights">
        {m.isOwner || m.moduleAccess.admin === "edit" ? <p className="m-0 mb-1.5 text-text2">{rightsSummary({ is_owner: m.isOwner, module_access: m.moduleAccess })}</p> : null}
        {granted.length > 0 ? (
          <div className="grid grid-cols-[1fr_auto] gap-y-[5px]">
            {granted.map((d) => (
              <div key={d.key} className="contents">
                <span className="text-text2">{rightsLabel(d.key)}</span>
                <span className="capitalize">{m.moduleAccess[d.key]}</span>
              </div>
            ))}
          </div>
        ) : m.isOwner ? null : (
          <p className="m-0 text-text2">No access to any module</p>
        )}
      </Section>
      {/* Not until the invite is finished (R-10). */}
      {m.status === "invited" ? null : (
        <Section title="Last sign-in">
          <span className="num text-text2">{signInBeforeJoining(m) ? "—" : lastSignIn(memberSignInAt(m), tz)}</span>
        </Section>
      )}
      {commission ? (
        <Section title="Commission">
          <Commission key={m.id} memberId={m.id} terms={commission} today={today} canEdit={canEdit} />
        </Section>
      ) : null}
      {/* The real fate of the last link's email: platform admins only (relinkVoids marks one). */}
      {relinkVoids && m.delivery ? (
        <Section title="Last email">
          <span className="num text-text2">
            {DELIVERY_LABEL[m.delivery.state]}
            {m.delivery.error ? ` (${m.delivery.error})` : ""}, {formatDayTime(m.delivery.at, tz)}
          </span>
        </Section>
      ) : null}
      {canEdit && relink ? (
        <Section title={m.status === "invited" ? "Invite" : "Access"}>
          <NewLinkButton
            key={`${m.id}-${m.updatedAt}`}
            memberId={m.id}
            name={m.name || m.email}
            label={m.status === "invited" ? "New invite link" : "Reset access"}
            voids={relinkVoids}
            platform={relinkVoids}
          />
        </Section>
      ) : null}
      {canEdit && (offer.toggle || offer.edit) ? (
        <div className="mt-auto flex flex-col gap-2">
          {offer.toggle ? <ActiveToggle key={`${m.id}-${m.isActive}`} memberId={m.id} active={m.isActive} name={m.name || m.email} /> : null}
          {offer.edit ? (
            <Link href={editHref} scroll={false} className={buttonClass("primary")}>
              Edit
            </Link>
          ) : null}
        </div>
      ) : null}
    </DetailPanel>
  );
}

/** Team of the active room (spec 5.3). Room admins see it; only those with admin: edit change anything. */
export default async function TeamPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requireModule("admin");
  const sp = await searchParams;
  const state = parseGridState(sp, TEAM_SCHEMA);
  const canEdit = hasModuleAccess(s, "admin", "edit");
  const viewer = viewerRights(s);
  const tz = s.timezone;

  const [all, prefs, settings] = await Promise.all([loadTeam(s.organization.id, s.isPlatformAdmin), loadTablePrefs("team"), loadTableSettings("team")]);
  const rows = viewTeam(all, state);
  const range = pageRange(state.page, settings.pageSize);
  const open = state.id ? all.find((m) => m.id === state.id) : undefined;

  const commission = open && open.status !== "invited" ? await loadCommissionTerms(s.organization.id, open.id) : null;

  const listHref = gridHref(PATH, TEAM_SCHEMA, state, {});
  const closePanelHref = gridHref(PATH, TEAM_SCHEMA, state, { id: null });
  const editHref = withParams(PATH, new URLSearchParams(listHref.split("?")[1] ?? ""), { edit: "1" });
  const enabled = s.organization.enabled_modules;
  const inviteOpen = canEdit && sp.invite === "1";
  const editOpen = canEdit && sp.edit === "1" && open !== undefined;

  const target: MemberRights | null = open ? { id: open.id, is_owner: open.isOwner, is_active: open.isActive, module_access: open.moduleAccess } : null;
  const lockedReason = open && open.isOwner && !viewer.is_owner ? "Only an owner can change an owner's access." : null;

  return (
    <div className="flex min-h-0 flex-1">
      <DataGrid
        tableKey="team"
        pathname={PATH}
        schema={TEAM_SCHEMA}
        searchParams={sp}
        state={state}
        columns={columns(tz, s.displayTimezone)}
        rows={rows.slice(range.from, range.to + 1)}
        total={rows.length}
        filters={TEAM_FILTERS}
        prefs={prefs}
        pageSize={settings.pageSize}
        empty={<EmptyState title="No members yet" body="People you invite appear here." />}
      />
      {open ? (
        <MemberPanel
          m={open}
          tz={s.displayTimezone}
          closeHref={closePanelHref}
          editHref={editHref}
          canEdit={canEdit}
          viewer={viewer}
          relink={canEdit && canRelink(viewer, s.isPlatformAdmin ? "platform" : "room_admin", open, s.organization.id)}
          relinkVoids={s.isPlatformAdmin}
          commission={commission}
          today={todayIn(tz)}
        />
      ) : state.id ? (
        // An id that is not a member of this room (gone, mistyped, or another room's): not found, nothing else.
        <MissingRecordPanel closeHref={closePanelHref} />
      ) : null}
      {/* focusFirstField, not autoFocus: the dialog notes the opener first and gives the focus back on close (R-8). */}
      {inviteOpen ? (
        <Dialog open title="Invite member" closeHref={listHref} width="lg" focusFirstField>
          <InviteForm rows={matrixRows(enabled)} allowed={allowedLevels(viewer, null)} closeHref={listHref} platform={s.isPlatformAdmin} ownerAllowed={canGrantOwner(viewer)} emailReady={emailConfigured()} />
        </Dialog>
      ) : null}
      {editOpen && open && target ? (
        <Dialog open title={`Edit ${open.name || open.email}`} closeHref={listHref} width="lg">
          <MemberForm
            key={open.id}
            member={{ id: open.id, title: open.title, isOwner: open.isOwner, moduleAccess: open.moduleAccess, updatedAt: open.updatedAt }}
            rows={matrixRows(enabled)}
            allowed={allowedLevels(viewer, target)}
            ownerChoice={viewer.id === open.id && open.isOwner ? "self" : canGrantOwner(viewer) && viewer.id !== open.id ? "edit" : "fixed"}
            self={viewer.id === open.id}
            locked={lockedReason}
            closeHref={listHref}
          />
        </Dialog>
      ) : null}
    </div>
  );
}
