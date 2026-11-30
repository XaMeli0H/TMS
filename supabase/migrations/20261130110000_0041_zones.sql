-- 0041. Zones (feedback item 3): a place may be a zone (yard, shop or restricted); its
-- circle is the place's own geofence_radius_m around its coordinates. A trailer gets a
-- hand-set home yard.
--
-- No earlier migration is edited. What this adds:
--
--   1. places.zone_kind (null, yard, shop, restricted). A zone needs coordinates (the
--      circle has a centre). Added to the client's insert and update column grants.
--   2. trailers.home_place_id: the trailer's home yard, a place of the same room (composite
--      foreign key). A trigger requires a live yard, but only when the value is set or
--      changed, so a yard that later becomes a shop or is archived does not block edits
--      of the trailer (error home_yard_invalid, SQLSTATE 23514).
--   3. fleet_unattached_trailers gets two last columns: home_place_id and home_yard_name.
--      Still security_invoker = true, no security_barrier.
--   4. Self-tests (the temporary rooms are removed in the same block).

begin;

-- ── 1. places.zone_kind ────────────────────────────────────────────────────

alter table public.places
  add column zone_kind text check (zone_kind in ('yard', 'shop', 'restricted'));
alter table public.places
  add constraint places_zone_needs_coordinates check (zone_kind is null or lat is not null);

grant insert (zone_kind) on table public.places to authenticated;
grant update (zone_kind) on table public.places to authenticated;

create index places_zones_idx on public.places (organization_id, name)
  where zone_kind is not null and archived_at is null;

-- ── 2. trailers.home_place_id ──────────────────────────────────────────────

alter table public.trailers add column home_place_id uuid;
alter table public.trailers
  add constraint trailers_home_place_fk foreign key (organization_id, home_place_id)
  references public.places (organization_id, id);

grant insert (home_place_id) on table public.trailers to authenticated;
grant update (home_place_id) on table public.trailers to authenticated;

create index trailers_home_place_idx on public.trailers (organization_id, home_place_id)
  where home_place_id is not null;

-- The home yard must be a live yard of the trailer's room when it is set or changed.
-- Security invoker on purpose: a caller who cannot read places cannot set a home yard.
create function public.trailers_home_place_check() returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.home_place_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.home_place_id is not distinct from old.home_place_id then
    return new;
  end if;
  if not exists (
    select 1 from public.places p
     where p.organization_id = new.organization_id
       and p.id = new.home_place_id
       and p.zone_kind = 'yard'
       and p.archived_at is null
  ) then
    raise exception 'home_yard_invalid' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.trailers_home_place_check() from public, anon, authenticated;

create trigger trailers_home_place_check
  before insert or update of home_place_id on public.trailers
  for each row execute function public.trailers_home_place_check();

-- ── 3. fleet_unattached_trailers: home yard columns ───────────────────────

create or replace view public.fleet_unattached_trailers with (security_invoker = true) as
select
  tl.id,
  tl.organization_id,
  tl.unit_number,
  tl.status,
  tl.plate_number,
  tl.plate_state,
  tl.equipment_type,
  tlt.label as type_label,
  tl.ownership,
  tlo.label as ownership_label,
  d.id as driver_id,
  case when d.id is null then null else d.first_name || ' ' || d.last_name end as driver_name,
  null::timestamptz as archived_at,
  tl.home_place_id,
  hp.name as home_yard_name
from public.trailers tl
left join public.fleet_options tlt
  on tlt.organization_id = tl.organization_id and tlt.id = tl.equipment_type_option_id
left join public.fleet_options tlo
  on tlo.organization_id = tl.organization_id and tlo.id = tl.ownership_option_id
left join public.equipment_assignments ea
  on ea.organization_id = tl.organization_id and ea.trailer_id = tl.id and ea.ended_at is null
left join public.drivers d
  on d.organization_id = ea.organization_id and d.id = ea.driver_id
left join public.places hp
  on hp.organization_id = tl.organization_id and hp.id = tl.home_place_id
where tl.archived_at is null
  and (ea.id is null
       or not exists (
         select 1 from public.equipment_assignments tk
          where tk.organization_id = tl.organization_id and tk.driver_id = ea.driver_id
            and tk.asset_type = 'truck' and tk.ended_at is null));

revoke all on table public.fleet_unattached_trailers from public, anon, authenticated;
grant select on table public.fleet_unattached_trailers to authenticated;
grant all on table public.fleet_unattached_trailers to service_role;

-- ── 4. Self-tests inside this transaction ──────────────────────────────────

do $$
declare
  v_org uuid;
  v_other uuid;
  v_yard uuid;
  v_shop uuid;
  v_archived uuid;
  v_foreign uuid;
  v_trailer uuid;
  v_failed boolean;
  v_state text;
  v_msg text;
  c text;
begin
  foreach c in array array['zone_kind'] loop
    if not has_column_privilege('authenticated', 'public.places', c, 'insert')
       or not has_column_privilege('authenticated', 'public.places', c, 'update') then
      raise exception '0041: authenticated cannot write places.%', c;
    end if;
  end loop;
  if not has_column_privilege('authenticated', 'public.trailers', 'home_place_id', 'insert')
     or not has_column_privilege('authenticated', 'public.trailers', 'home_place_id', 'update') then
    raise exception '0041: authenticated cannot write trailers.home_place_id';
  end if;
  if has_table_privilege('anon', 'public.fleet_unattached_trailers', 'select,insert,update,delete')
     or has_table_privilege('authenticated', 'public.fleet_unattached_trailers', 'insert,update,delete,truncate')
     or not has_table_privilege('authenticated', 'public.fleet_unattached_trailers', 'select') then
    raise exception '0041: wrong privileges on fleet_unattached_trailers';
  end if;
  if not exists (select 1 from pg_class c2 where c2.oid = 'public.fleet_unattached_trailers'::regclass
                 and c2.reloptions @> array['security_invoker=true']
                 and not c2.reloptions @> array['security_barrier=true']) then
    raise exception '0041: fleet_unattached_trailers must be security_invoker without security_barrier';
  end if;

  insert into public.organizations (name) values ('0041 check') returning id into v_org;
  insert into public.organizations (name) values ('0041 other') returning id into v_other;

  insert into public.places (organization_id, name, address_line1, city, state, timezone, lat, lng, zone_kind)
    values (v_org, 'Main yard', '1 Yard Rd', 'Chicago', 'IL', 'America/Chicago', 41.8, -87.6, 'yard') returning id into v_yard;
  insert into public.places (organization_id, name, address_line1, city, state, timezone, lat, lng, zone_kind)
    values (v_org, 'Shop', '2 Shop Rd', 'Chicago', 'IL', 'America/Chicago', 41.9, -87.7, 'shop') returning id into v_shop;
  insert into public.places (organization_id, name, address_line1, city, state, timezone, lat, lng, zone_kind, archived_at)
    values (v_org, 'Old yard', '3 Old Rd', 'Chicago', 'IL', 'America/Chicago', 41.7, -87.5, 'yard', now()) returning id into v_archived;
  insert into public.places (organization_id, name, address_line1, city, state, timezone, lat, lng, zone_kind)
    values (v_other, 'Other yard', '4 Other Rd', 'Dallas', 'TX', 'America/Chicago', 32.8, -96.8, 'yard') returning id into v_foreign;

  -- A zone needs coordinates.
  begin
    insert into public.places (organization_id, name, address_line1, city, state, timezone, zone_kind)
      values (v_org, 'No coords', '5 Nowhere', 'Chicago', 'IL', 'America/Chicago', 'yard');
    v_failed := false;
  exception when check_violation then v_failed := true;
  end;
  if not v_failed then raise exception '0041: a zone without coordinates was accepted'; end if;

  -- An unknown kind is refused.
  begin
    insert into public.places (organization_id, name, address_line1, city, state, timezone, lat, lng, zone_kind)
      values (v_org, 'Bad kind', '6 Bad Rd', 'Chicago', 'IL', 'America/Chicago', 41.8, -87.6, 'depot');
    v_failed := false;
  exception when check_violation then v_failed := true;
  end;
  if not v_failed then raise exception '0041: an unknown zone kind was accepted'; end if;

  -- A live yard of the room is accepted.
  insert into public.trailers (organization_id, unit_number, home_place_id) values (v_org, 'ZT0041', v_yard) returning id into v_trailer;

  -- A shop is refused.
  begin
    update public.trailers set home_place_id = v_shop where id = v_trailer;
    v_failed := false;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    v_failed := v_state = '23514' and v_msg = 'home_yard_invalid';
  end;
  if not v_failed then raise exception '0041: a shop was accepted as home yard (%, %)', v_state, v_msg; end if;

  -- An archived yard is refused.
  begin
    update public.trailers set home_place_id = v_archived where id = v_trailer;
    v_failed := false;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    v_failed := v_state = '23514' and v_msg = 'home_yard_invalid';
  end;
  if not v_failed then raise exception '0041: an archived yard was accepted as home yard (%, %)', v_state, v_msg; end if;

  -- Another room's place is refused: the trigger runs before the composite foreign key
  -- and does not see a place of another room, so it answers first; the key is the backstop.
  begin
    update public.trailers set home_place_id = v_foreign where id = v_trailer;
    v_failed := false;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    v_failed := v_state = '23514' and v_msg = 'home_yard_invalid';
  end;
  if not v_failed then raise exception '0041: another room''s place was accepted as home yard (%, %)', v_state, v_msg; end if;

  if not exists (select 1 from pg_constraint k
                  where k.conname = 'trailers_home_place_fk' and k.conrelid = 'public.trailers'::regclass
                    and k.confrelid = 'public.places'::regclass and k.contype = 'f'
                    and (select array_agg(a.attname::text order by u.ord) from unnest(k.conkey) with ordinality u(n, ord) join pg_attribute a on a.attrelid = k.conrelid and a.attnum = u.n) = array['organization_id', 'home_place_id']
                    and (select array_agg(a.attname::text order by u.ord) from unnest(k.confkey) with ordinality u(n, ord) join pg_attribute a on a.attrelid = k.confrelid and a.attnum = u.n) = array['organization_id', 'id']) then
    raise exception '0041: trailers_home_place_fk is wrong';
  end if;

  -- The view shows the yard's name.
  if (select home_yard_name from public.fleet_unattached_trailers where id = v_trailer) is distinct from 'Main yard'
     or (select home_place_id from public.fleet_unattached_trailers where id = v_trailer) is distinct from v_yard then
    raise exception '0041: fleet_unattached_trailers does not show the home yard';
  end if;

  -- An unchanged home yard of a former yard passes: on another column and on the same value.
  update public.places set zone_kind = 'shop' where id = v_yard;
  update public.trailers set notes = 'still fine' where id = v_trailer;
  update public.trailers set home_place_id = v_yard where id = v_trailer;
  -- A set value on another trailer insert is checked anew.
  begin
    insert into public.trailers (organization_id, unit_number, home_place_id) values (v_org, 'ZT0041B', v_yard);
    v_failed := false;
  exception when check_violation then v_failed := true;
  end;
  if not v_failed then raise exception '0041: a former yard was accepted for a new trailer'; end if;

  delete from public.trailers where organization_id in (v_org, v_other);
  delete from public.places where organization_id in (v_org, v_other);
  delete from public.organizations where id in (v_org, v_other);
end $$;

commit;
