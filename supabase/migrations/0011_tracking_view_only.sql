-- Tracking is view-only for admins and agents: they see links, sources and numbers, and only the owner changes them.
-- The dashboard hides the buttons; these rules make sure nothing else can change them either.

create function is_owner() returns boolean language sql stable as $$ select has_role('owner'); $$;
revoke execute on function is_owner() from public, anon;
grant execute on function is_owner() to authenticated, service_role;

drop policy links_crm on links;
create policy links_read on links for select to authenticated using (is_crm());
create policy links_write on links for all to authenticated using (is_owner()) with check (is_owner());

drop policy source_codes_crm on source_codes;
create policy source_codes_read on source_codes for select to authenticated using (is_crm());
create policy source_codes_write on source_codes for all to authenticated using (is_owner()) with check (is_owner());

-- Tracking → Setup (business username, pixel, test code). Admins keep changing every other setting.
create policy settings_tracking_insert on settings as restrictive for insert to authenticated with check (key not like 'tracking.%' or is_owner());
create policy settings_tracking_update on settings as restrictive for update to authenticated
  using (key not like 'tracking.%' or is_owner()) with check (key not like 'tracking.%' or is_owner());
create policy settings_tracking_delete on settings as restrictive for delete to authenticated using (key not like 'tracking.%' or is_owner());

-- Meta tokens belong to Tracking too.
create or replace function set_secret(k text, v text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  if k like 'meta.%' and not is_owner() then raise exception 'Only the owner can change Tracking'; end if;
  if v is null or v = '' then
    delete from secrets where key = k;
  else
    insert into secrets (key, value) values (k, v)
    on conflict (key) do update set value = excluded.value, updated_at = now();
  end if;
end $$;
