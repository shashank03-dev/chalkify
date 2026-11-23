-- Schema (spec section 5). Columns match contracts/db.ts. Every tenant table carries org_id for RLS.
-- Supabase is used as Postgres + Storage only; auth is the custom backend (src/auth, workers/auth).

create extension if not exists pgcrypto;
create extension if not exists vector;

create table orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 200),
  created_at timestamptz not null default now()
);

create table users (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  role text not null check (role in ('org_admin', 'teacher', 'student')),
  display_name text not null check (length(display_name) between 1 and 60),
  password_hash text,
  email text,
  is_minor boolean not null default true,
  totp_secret text,
  created_at timestamptz not null default now(),
  -- Students: minimum data only (name, class, join code). No email.
  constraint students_have_no_email check (role <> 'student' or email is null)
);
create unique index users_email_key on users (lower(email)) where email is not null;
create index users_org_idx on users (org_id);

create table memberships (
  user_id uuid not null references users(id) on delete cascade,
  org_id uuid not null references orgs(id) on delete cascade,
  role text not null check (role in ('org_admin', 'teacher', 'student')),
  primary key (user_id, org_id)
);

create table refresh_tokens (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  family_id uuid not null,
  token_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  used_at timestamptz
);
create index refresh_tokens_family_idx on refresh_tokens (family_id);

-- Not in contracts/db.ts yet (reported as a contract change): single-use 30 min reset tokens.
create table password_reset_tokens (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz
);

-- Not in contracts/db.ts yet: last accepted TOTP step, to block code replay.
create table totp_state (
  user_id uuid primary key references users(id) on delete cascade,
  last_counter bigint not null default -1
);

create table parental_consents (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references users(id) on delete cascade deferrable initially deferred,
  guardian_contact text not null check (length(guardian_contact) > 0),
  method text not null check (length(method) > 0),
  scope text not null check (length(scope) > 0),
  recorded_by uuid not null references users(id),
  ts timestamptz not null default now()
);

create table auth_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users(id) on delete set null,
  org_id uuid references orgs(id) on delete set null,
  kind text not null,
  meta jsonb not null default '{}'::jsonb,
  ts timestamptz not null default now()
);
create index auth_events_org_ts_idx on auth_events (org_id, ts desc);

create table classrooms (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  name text not null,
  projector_profile jsonb not null default '{"width":1920,"height":1080,"aspect":"16:9","safeInsetPct":5,"minFontPx":28}'::jsonb,
  join_code text not null unique check (join_code ~ '^[A-Z0-9]{4,16}$')
);

-- Not in contracts/db.ts yet: which students belong to which class (join-code login).
create table classroom_students (
  classroom_id uuid not null references classrooms(id) on delete cascade,
  student_id uuid not null references users(id) on delete cascade,
  org_id uuid not null references orgs(id) on delete cascade,
  primary key (classroom_id, student_id)
);

create table courses (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  classroom_id uuid not null references classrooms(id) on delete cascade,
  name text not null,
  subject text not null check (subject in ('maths', 'chemistry', 'physics', 'biology', 'computer_science'))
);

create table lectures (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  classroom_id uuid not null references classrooms(id) on delete cascade,
  teacher_ids uuid[] not null default '{}',
  status text not null default 'draft' check (status in ('draft', 'live', 'ended')),
  started_at timestamptz,
  ended_at timestamptz
);

create table topic_maps (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  lecture_id uuid not null references lectures(id) on delete cascade,
  nodes jsonb not null default '[]'::jsonb
);

create table topic_nodes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  topic_map_id uuid not null references topic_maps(id) on delete cascade,
  node_key text not null,
  embedding vector(384)
);
create index topic_nodes_embedding_idx on topic_nodes using hnsw (embedding vector_cosine_ops);

create table transcript_segments (
  id uuid primary key,
  org_id uuid not null references orgs(id) on delete cascade,
  lecture_id uuid not null references lectures(id) on delete cascade,
  speaker_id uuid references users(id) on delete set null,
  text text not null,
  t_start double precision not null,
  t_end double precision not null,
  is_final boolean not null,
  voice_score real
);
create index transcript_segments_lecture_idx on transcript_segments (lecture_id, t_start);

create table board_ops (
  id uuid primary key,
  org_id uuid not null references orgs(id) on delete cascade,
  lecture_id uuid not null references lectures(id) on delete cascade,
  op jsonb not null,
  origin text not null check (origin in ('ai', 'teacher', 'student')),
  segment_id uuid,
  ts timestamptz not null default now()
);
create index board_ops_lecture_ts_idx on board_ops (lecture_id, ts);

create table components (
  id text primary key,
  org_id uuid references orgs(id) on delete cascade, -- null = built-in library
  name text not null,
  subject text[] not null default '{}',
  tags text[] not null default '{}'
);

create table component_versions (
  id uuid primary key default gen_random_uuid(),
  component_id text not null references components(id) on delete cascade,
  version text not null,
  definition jsonb not null,
  embedding vector(384),
  published_at timestamptz not null default now(),
  unique (component_id, version)
);

create table placed_diagrams (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  lecture_id uuid not null references lectures(id) on delete cascade,
  component_version_id uuid not null references component_versions(id),
  mode text not null default 'static' check (mode in ('static', 'stop-motion', 'smooth')),
  current_step int not null default 0,
  step_timestamps double precision[] not null default '{}'
);

create table usage_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  lecture_id uuid not null references lectures(id) on delete cascade,
  kind text not null check (kind in ('asr_minutes', 'llm_input_tokens', 'llm_output_tokens')),
  units double precision not null check (units >= 0),
  cost_usd numeric(12, 6) not null check (cost_usd >= 0),
  ts timestamptz not null default now()
);

create table attention_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  lecture_id uuid not null references lectures(id) on delete cascade,
  diagram_id text not null,
  minute int not null,
  focus_ratio real not null check (focus_ratio between 0 and 1),
  lost_taps int not null default 0
);

create table lecture_checkpoints (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  lecture_id uuid not null references lectures(id) on delete cascade,
  snapshot jsonb not null,
  ai_action_id text,
  ts timestamptz not null default now(),
  unique (lecture_id, ai_action_id) -- idempotent per AI action (F6)
);

create table ai_actions (
  id uuid primary key,
  org_id uuid not null references orgs(id) on delete cascade,
  lecture_id uuid not null references lectures(id) on delete cascade,
  action text not null,
  node_id text,
  confidence real not null,
  accepted boolean not null default false,
  dismissed boolean not null default false,
  meta jsonb not null default '{}'::jsonb,
  ts timestamptz not null default now()
);
create index ai_actions_lecture_idx on ai_actions (lecture_id, ts);

create table teacher_profiles (
  user_id uuid primary key references users(id) on delete cascade,
  org_id uuid not null references orgs(id) on delete cascade,
  style jsonb not null default '{}'::jsonb,
  font_url text,
  voiceprint_ref text
);

create table textbook_sources (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  title text not null,
  storage_path text not null
);

create table definitions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  source_id uuid not null references textbook_sources(id) on delete cascade,
  page int not null check (page > 0),
  text text not null,
  simplified text not null
);
