-- public.app_feedback, Supabase project mlofjzlmncgnhxbiuemf (outreach / SummaryAI). Applied 2026-12-19 as migration "app_feedback".
create table if not exists public.app_feedback (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  package text not null check (char_length(package) between 3 and 128),
  version_name text not null check (char_length(version_name) <= 64),
  version_code integer not null check (version_code >= 0),
  locale text not null check (char_length(locale) <= 35),
  answer text not null check (answer in ('yes','no','uninstall')),  -- 'uninstall' added 2026-12-19, migration "app_feedback_reasons"
  text text check (text is null or char_length(text) <= 2000),
  ip_hash text check (ip_hash is null or char_length(ip_hash) <= 64),
  placement text check (placement is null or placement ~ '^[a-z0-9_]{1,40}$'),  -- applied 2026-12-19 as migration "app_feedback_placement"
  reasons text[] check (reasons is null or (cardinality(reasons) between 1 and 6 and reasons <@ array['didnt_work_on_site','too_slow','missing_feature','found_better','privacy_concern','only_needed_once']::text[]))  -- applied 2026-12-19 as migration "app_feedback_reasons"
);
comment on table public.app_feedback is 'In-app "Enjoying <App>?" answers, written by the kreativekoala.llc Worker (/api/feedback) with the service key. ip_hash is a salted HMAC of the caller IP; the raw IP is never stored.';
create index if not exists app_feedback_package_created_idx on public.app_feedback (package, created_at desc);
create index if not exists app_feedback_created_idx on public.app_feedback (created_at);  -- daily cap count; applied 2026-12-19 as migration "app_feedback_created_idx"
alter table public.app_feedback enable row level security;  -- no policies: only the service key can read or write
revoke all on public.app_feedback from anon, authenticated;
comment on column public.app_feedback.placement is 'Where in the app the question was shown (e.g. after_export). Null = sent by an app version without placement; unknown = the app sent an invalid value.';
comment on column public.app_feedback.reasons is 'Uninstall page (/uninstalled) reason ids, fixed list in src/feedback.mjs REASONS. Null when none were ticked or for in-app card answers.';
alter table public.app_feedback add column if not exists prompt_id uuid;  -- applied 2026-12-23 as migration "app_feedback_prompt_id"
create unique index if not exists app_feedback_prompt_id_key on public.app_feedback (prompt_id);  -- nulls stay distinct: old rows and posts without it are unaffected
comment on column public.app_feedback.prompt_id is 'Random UUID per showing of the Enjoying card (RatingKit-Android :enjoy, 2026-12-23), never a user or install id. The No is posted at the tap and its later text merges into the same row (Worker upsert on this column).';
-- applied 2026-12-23 as migration "app_feedback_app_reasons" (in-app No step: one-tap reasons + context):
alter table public.app_feedback drop constraint app_feedback_reasons_check;
alter table public.app_feedback add constraint app_feedback_reasons_check check (reasons is null or (cardinality(reasons) between 1 and 9 and reasons <@ array['didnt_work_on_site','too_slow','missing_feature','found_better','privacy_concern','only_needed_once','something_broke','wrong_results','other']::text[]));
alter table public.app_feedback add column if not exists last_action text check (last_action is null or last_action ~ '^[a-z0-9_]{1,40}$');
alter table public.app_feedback add column if not exists error_code text check (error_code is null or error_code ~ '^[A-Za-z0-9_.:-]{1,40}$');
-- applied 2026-12-25 as docs/feedback/migrations/20261225_app_feedback_device_columns.sql (device fields + view public.app_feedback_real; see that file).
alter table public.app_feedback add column if not exists device_model text check (device_model is null or char_length(device_model) <= 64);
alter table public.app_feedback add column if not exists sdk_int integer check (sdk_int is null or sdk_int between 1 and 99);
alter table public.app_feedback add column if not exists installer text check (installer is null or char_length(installer) <= 100);
alter table public.app_feedback add column if not exists is_test_lab boolean;
alter table public.app_feedback add column if not exists robot_suspect boolean;
alter table public.app_feedback add column if not exists prtest boolean;
