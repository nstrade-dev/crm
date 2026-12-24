-- A customer's phase can be "not set": the team can clear it, and new customers start that way instead of being put in
-- the first phase without anyone looking. Resolving a chat still asks for a phase. Run this after 0012_contact_phases.sql.

-- A phase always comes with when it was set (and by whom, for a teammate); clearing it clears both.
create or replace function contact_phase() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('crm.moving_phase', true), '') = 'on' then return new; end if; -- delete_phase keeps who and when
  if new.phase_id is null then
    new.phase_at := null;
    new.phase_by := null;
  elsif auth.uid() is not null then
    new.phase_at := now();
    new.phase_by := auth.uid();
  else
    new.phase_at := coalesce(new.phase_at, now());
  end if;
  return new;
end $$;

alter table contacts alter column phase_id drop not null;

-- Customers nobody had checked were only in a phase because the database put them there.
update contacts set phase_id = null where phase_at is null;
