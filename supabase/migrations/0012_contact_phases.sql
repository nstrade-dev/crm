-- Contact phases: how far each customer is with us (Leads → Warm → Interest → NDA → Buy product).
-- Unlike tags, a phase is required: every contact always has exactly one. New customers start in the first phase.
-- The CRM team moves customers between phases; only the owner adds, renames, reorders or removes the phases themselves.
-- Also: a birthday on every contact. Run this after 0011_tracking_view_only.sql.

create table phases (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> '' and length(name) <= 40),
  color text not null default 'gray',
  position int not null default 0,
  created_at timestamptz not null default now()
);
create unique index phases_name on phases (lower(btrim(name)));

insert into phases (name, color, position) values
  ('Leads', 'blue', 0), ('Warm', 'amber', 1), ('Interest', 'orange', 2), ('NDA', 'purple', 3), ('Buy product', 'green', 4);

alter table contacts
  add column phase_id uuid references phases on delete restrict,
  add column phase_at timestamptz,                                     -- when a teammate last set it; null = nobody has checked it yet
  add column phase_by uuid references profiles on delete set null,
  add column birthday date check (birthday >= '1900-01-01');

-- Customers already tagged on this path (New Leads, Interest, NDA …) start at the furthest phase they reached.
with reached as (
  select ct.contact_id, ct.tag_id, ct.created_at, ct.created_by from contact_tags ct
  union all
  select c.contact_id, k.tag_id, k.created_at, k.created_by from chat_marks k join conversations c on c.id = k.conversation_id where k.kind = 'tag'
),
furthest as (
  select distinct on (r.contact_id) r.contact_id, p.id as phase_id, r.created_at, r.created_by
  from reached r join tags t on t.id = r.tag_id
  join phases p on lower(p.name) = case lower(btrim(t.name)) when 'new leads' then 'leads' else lower(btrim(t.name)) end
  order by r.contact_id, p.position desc, r.created_at desc
)
update contacts c set phase_id = f.phase_id, phase_at = f.created_at, phase_by = f.created_by from furthest f where f.contact_id = c.id;
update contacts set phase_id = (select id from phases order by position, created_at limit 1) where phase_id is null;

alter table contacts alter column phase_id set not null;
create index contacts_phase on contacts (phase_id);

-- New customers get the first phase on their own. When a teammate sets a phase (even the same one, to confirm it),
-- the database notes who and when.
create function contact_phase() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.phase_id is null then
    select id into new.phase_id from phases order by position, created_at limit 1;
  elsif auth.uid() is not null and coalesce(current_setting('crm.moving_phase', true), '') <> 'on' then
    new.phase_at := now();
    new.phase_by := auth.uid();
  end if;
  return new;
end $$;
create trigger contacts_phase_set before insert or update of phase_id on contacts for each row execute function contact_phase();

-- Removing a phase always says where its customers go, so nobody is left without one and the last phase cannot go.
create function delete_phase(p_id uuid, p_move_to uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_owner() then raise exception 'Only the owner can change the phases'; end if;
  if p_move_to is null or p_move_to = p_id or not exists (select 1 from phases where id = p_move_to) then
    raise exception 'Choose another phase for its customers first';
  end if;
  perform set_config('crm.moving_phase', 'on', true);
  update contacts set phase_id = p_move_to where phase_id = p_id;
  perform set_config('crm.moving_phase', '', true);
  delete from phases where id = p_id;
end $$;

-- How many customers are in each phase, and how many of them nobody has checked yet.
create function phase_counts() returns table (phase_id uuid, contacts int, unchecked int)
language sql stable security definer set search_path = public as $$
  select c.phase_id, count(*)::int, (count(*) filter (where c.phase_at is null))::int from contacts c where is_crm() group by c.phase_id;
$$;

alter table phases enable row level security;
create policy phases_read on phases for select to authenticated using (is_crm());
create policy phases_add on phases for insert to authenticated with check (is_owner());
create policy phases_change on phases for update to authenticated using (is_owner()) with check (is_owner());
revoke all on phases from anon, authenticated;
grant select, insert, update on phases to authenticated;   -- no delete: that goes through delete_phase
grant all on phases to service_role;

revoke execute on function contact_phase() from public, anon, authenticated;
revoke execute on function delete_phase(uuid, uuid), phase_counts() from public, anon;
grant execute on function delete_phase(uuid, uuid), phase_counts() to authenticated, service_role;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table phases;
  end if;
end $$;
