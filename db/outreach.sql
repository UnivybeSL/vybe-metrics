-- Outreach schema for the Univybe dashboard.
-- Run once on the Neon PRIMARY (not the read replica) as the database owner,
-- e.g. in the Neon SQL editor. Safe to re-run.
--
-- It creates:
--   * schema `outreach` holding the dashboard's own data (the Laravel app never touches it)
--   * role `outreach_rw`: can read/write `outreach` only, and has NO access to the app's tables
--
-- After running, set OUTREACH_DATABASE_URL to a connection string for `outreach_rw`
-- on the primary endpoint (Neon dashboard -> Connect -> role outreach_rw).

create schema if not exists outreach;

-- Saved audiences: a name plus the filter set. Re-evaluated at send time.
create table if not exists outreach.audiences (
  id          bigint generated always as identity primary key,
  name        text not null,
  filter      jsonb not null,
  created_by  text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Emails that must never be sent to (unsubscribed, hard-bounced, complained).
-- Mirrored from Brevo; also editable by hand.
create table if not exists outreach.suppressions (
  email       text primary key,           -- always stored lower-case
  reason      text not null default 'unsubscribed',
  created_at  timestamptz not null default now()
);

-- Campaigns (used by the campaign editor, next step of the build).
create table if not exists outreach.campaigns (
  id                 bigint generated always as identity primary key,
  subject            text not null default '',
  content            jsonb not null default '{}'::jsonb,
  audience_filter    jsonb not null default '{}'::jsonb,
  audience_id        bigint references outreach.audiences(id) on delete set null,
  status             text not null default 'draft',   -- draft | scheduled | sending | sent | failed
  sent_by            text not null default '',
  scheduled_at       timestamptz,
  sent_at            timestamptz,
  brevo_campaign_id  bigint,
  brevo_list_id      bigint,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- Exactly who each campaign went to (the audience is re-evaluated at send time,
-- so this is the historical record).
create table if not exists outreach.sends (
  campaign_id  bigint not null references outreach.campaigns(id) on delete cascade,
  student_id   bigint not null,
  email        text not null,
  created_at   timestamptz not null default now(),
  primary key (campaign_id, student_id)
);

-- Settings such as app deep-link patterns (key -> value).
create table if not exists outreach.settings (
  key    text primary key,
  value  text not null
);

insert into outreach.settings (key, value) values
  ('link.opportunity',     'https://app.univybesl.com/opportunities/{uuid}'),
  ('link.course',          'https://app.univybesl.com/courses/{id}'),
  ('link.roadmap',         'https://app.univybesl.com/roadmaps/{id}'),
  ('link.gig',             'https://app.univybesl.com/gigs/{id}'),
  ('link.ambassador_event','https://app.univybesl.com/events/{id}')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Role. Replace the password before running, or set it afterwards in the
-- Neon console (Roles -> outreach_rw -> Reset password).
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'outreach_rw') then
    create role outreach_rw login password 'CHANGE_ME_TO_A_LONG_RANDOM_PASSWORD';
  end if;
end $$;

grant usage on schema outreach to outreach_rw;
grant select, insert, update, delete on all tables in schema outreach to outreach_rw;
grant usage, select on all sequences in schema outreach to outreach_rw;
alter default privileges in schema outreach grant select, insert, update, delete on tables to outreach_rw;
alter default privileges in schema outreach grant usage, select on sequences to outreach_rw;

-- outreach_rw is deliberately granted nothing on the app's tables in `public`.
-- Student data is read through the existing read-only DATABASE_URL instead.
