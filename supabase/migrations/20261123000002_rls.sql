-- Row-level security (spec 5). Policies read sub, org_id and role from the custom backend's JWT,
-- which PostgREST verifies (JWKS) and exposes as request.jwt.claims. Defence in depth: claims with a
-- past exp are treated as no claims at all.

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;

create schema if not exists app;
grant usage on schema app to anon, authenticated;

create or replace function app.claims() returns jsonb
language sql stable as $$
  select case
    when c is null then '{}'::jsonb
    when (c ->> 'exp') is null or (c ->> 'exp')::bigint <= extract(epoch from now())::bigint then '{}'::jsonb
    else c
  end
  from (select nullif(current_setting('request.jwt.claims', true), '')::jsonb as c) s
$$;

create or replace function app.uid() returns uuid language sql stable as $$ select nullif(app.claims() ->> 'sub', '')::uuid $$;
create or replace function app.org_id() returns uuid language sql stable as $$ select nullif(app.claims() ->> 'org_id', '')::uuid $$;
create or replace function app.role() returns text language sql stable as $$ select app.claims() ->> 'role' $$;
create or replace function app.is_staff() returns boolean language sql stable as $$ select app.role() in ('teacher', 'org_admin') $$;

-- Enable RLS on every table; nothing is visible without a policy.
do $$
declare t text;
begin
  foreach t in array array[
    'orgs','users','memberships','refresh_tokens','password_reset_tokens','totp_state','parental_consents','auth_events',
    'classrooms','classroom_students','courses','lectures','topic_maps','topic_nodes','transcript_segments','board_ops',
    'components','component_versions','placed_diagrams','usage_events','attention_events','lecture_checkpoints',
    'ai_actions','teacher_profiles','textbook_sources','definitions'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Auth-server-only tables: no grants to anon/authenticated at all (service_role bypasses RLS).
-- refresh_tokens, password_reset_tokens, totp_state.

-- orgs: your own org.
grant select on orgs to authenticated;
create policy orgs_select on orgs for select to authenticated using (id = app.org_id());

-- users: column-restricted. password_hash, totp_secret and email are never readable through the API.
grant select (id, org_id, role, display_name, is_minor, created_at) on users to authenticated;
create policy users_select on users for select to authenticated
  using (org_id = app.org_id() and (app.is_staff() or id = app.uid()));

grant select on memberships to authenticated;
create policy memberships_select on memberships for select to authenticated
  using (org_id = app.org_id() and (app.is_staff() or user_id = app.uid()));

-- Consent records: staff of the student's org only.
grant select on parental_consents to authenticated;
create policy consents_select on parental_consents for select to authenticated
  using (app.is_staff() and exists (select 1 from users u where u.id = student_id and u.org_id = app.org_id()));

-- Audit log: org admins read their org.
grant select on auth_events to authenticated;
create policy auth_events_select on auth_events for select to authenticated
  using (org_id = app.org_id() and app.role() = 'org_admin');

grant select on classroom_students to authenticated;
create policy classroom_students_select on classroom_students for select to authenticated
  using (org_id = app.org_id() and (app.is_staff() or student_id = app.uid()));

-- Tables every org member can read (live view and replay); staff write.
do $$
declare t text;
begin
  foreach t in array array['classrooms','courses','lectures','topic_maps','topic_nodes','transcript_segments','board_ops','placed_diagrams','definitions'] loop
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (org_id = app.org_id())', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (org_id = app.org_id() and app.is_staff())', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (org_id = app.org_id() and app.is_staff()) with check (org_id = app.org_id())', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (org_id = app.org_id() and app.is_staff())', t || '_delete', t);
  end loop;
end $$;

-- Staff-only tables (AI logs, cost, attention, checkpoints, teacher profiles, sources).
do $$
declare t text;
begin
  foreach t in array array['ai_actions','usage_events','attention_events','lecture_checkpoints','teacher_profiles','textbook_sources'] loop
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for all to authenticated using (org_id = app.org_id() and app.is_staff()) with check (org_id = app.org_id() and app.is_staff())', t || '_staff', t);
  end loop;
end $$;

-- Component library: built-ins (org_id null) are readable by everyone signed in; org components by that org.
grant select on components, component_versions to authenticated;
create policy components_select on components for select to authenticated
  using (app.uid() is not null and (org_id is null or org_id = app.org_id()));
create policy component_versions_select on component_versions for select to authenticated
  using (exists (select 1 from components c where c.id = component_id and (c.org_id is null or c.org_id = app.org_id())) and app.uid() is not null);
