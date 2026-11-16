-- 0025. Safety and maintenance fixes (QA pass 2026-11-17, ACC-4).
--
-- An accident is closed with a note (docs/superpowers/specs/
-- 2026-11-15-phase-7-safety-design.md: "закрытие с заметкой"); 0012 left the
-- note optional. src/lib/safety/form.ts parseClosingNote refuses a blank note
-- first; this trigger is the database's own rule for any other path:
--
--   accidents_require_closing_note: a row that becomes closed (an insert that
--   is closed, or an update from open to closed), or a closed row whose note
--   is changed, needs a closing note that is not blank. Refused with
--   check_violation (23514) and the message closing_note_required
--   (src/lib/actions/safety.ts closeAccident shows it under the note).
--
-- Existing rows: nothing is re-checked. A trigger runs only for the rows a
-- statement writes, so an accident closed before this migration without a
-- note stays valid; it can still be edited (its other fields), archived and
-- reopened. Only setting its note to blank is refused, as for any closed row.
-- No table constraint is added on purpose: closed rows without a note may
-- exist in production.

begin;

create or replace function public.accidents_require_closing_note()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'closed'
     and (tg_op = 'INSERT' or old.status is distinct from 'closed' or new.closing_note is distinct from old.closing_note)
     and coalesce(btrim(new.closing_note), '') = '' then
    raise exception 'closing_note_required' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.accidents_require_closing_note() from public, anon, authenticated;

create trigger accidents_require_closing_note
  before insert or update of status, closing_note on public.accidents
  for each row execute function public.accidents_require_closing_note();

-- ── Self-test (rolled back by its own deletes) ────────────────────────────
do $$
declare
  v_org uuid;
  v_id uuid;
  v_failed boolean;
  t text;
begin
  insert into public.organizations (name) values ('0025 self-test') returning id into v_org;
  insert into public.accidents (organization_id, occurred_at, description) values (v_org, now(), 'x') returning id into v_id;
  foreach t in array array[
    -- closed without a note
    format($q$update public.accidents set status = 'closed', closed_at = now() where id = %L$q$, v_id),
    -- closed with a blank note
    format($q$update public.accidents set status = 'closed', closed_at = now(), closing_note = '   ' where id = %L$q$, v_id),
    -- inserted closed without a note
    format($q$insert into public.accidents (organization_id, occurred_at, description, status, closed_at) values (%L, now(), 'x', 'closed', now())$q$, v_org)] loop
    begin
      v_failed := false;
      execute t;
    exception when check_violation then
      v_failed := true;
    end;
    if not v_failed then
      raise exception '0025 behaviour: accepted %', t;
    end if;
  end loop;
  update public.accidents set status = 'closed', closed_at = now(), closing_note = 'Claim paid.' where id = v_id;
  -- An edit of another field of a closed accident is not a close.
  update public.accidents set notes = 'later' where id = v_id;
  update public.accidents set status = 'open', closed_at = null where id = v_id;
  delete from public.accidents where organization_id = v_org;
  delete from public.organizations where id = v_org;
end $$;

commit;
