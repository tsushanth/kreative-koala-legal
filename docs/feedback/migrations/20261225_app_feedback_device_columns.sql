-- public.app_feedback device fields for robot filtering (2026-12-25, owner-approved; privacy approval granted).
-- Supabase project mlofjzlmncgnhxbiuemf. Applied with the Management API (POST /v1/projects/<ref>/database/query) BEFORE the
-- Worker change (src/feedback.mjs) that writes these columns went live. Idempotent (IF NOT EXISTS / OR REPLACE).
-- Data change: an answer may now keep the phone model, Android API level, installing store package and three flags (Firebase
-- Test Lab, robot guess, debug build). No serial, Android ID, advertising id, account or raw IP. All nullable: old app
-- versions send none of them and keep working.
-- Rollback: 20261225_app_feedback_device_columns.rollback.sql (after the Worker is rolled back).

alter table public.app_feedback add column if not exists device_model text check (device_model is null or char_length(device_model) <= 64);
alter table public.app_feedback add column if not exists sdk_int integer check (sdk_int is null or sdk_int between 1 and 99);
alter table public.app_feedback add column if not exists installer text check (installer is null or char_length(installer) <= 100);
alter table public.app_feedback add column if not exists is_test_lab boolean;
alter table public.app_feedback add column if not exists robot_suspect boolean;
alter table public.app_feedback add column if not exists prtest boolean;
comment on column public.app_feedback.device_model is 'Build.MODEL as the app sent it (optionally after the manufacturer). Null = app version before 2026-12-25.';
comment on column public.app_feedback.robot_suspect is 'App guess OR Test Lab OR installer other than com.android.vending OR known store robot model (Worker, src/feedback.mjs).';

-- Answers from people: no robots, Test Lab, debug builds or test packages. Rows with null fields (older apps) stay in.
-- security_invoker: the view runs with the caller's rights, so RLS on app_feedback still applies (anon/authenticated get nothing).
create or replace view public.app_feedback_real with (security_invoker = on) as
select * from public.app_feedback
where coalesce(robot_suspect, false) = false
  and coalesce(prtest, false) = false
  and coalesce(is_test_lab, false) = false
  and package not like '%.prtest%' and package not like '%.debug' and package not like '%.dev'
  and not (device_model is not null and (
    (coalesce(sdk_int, -1) = 30 and (device_model in ('OnePlus8Pro','IN2025','IN2023') or device_model like '% OnePlus8Pro' or device_model like '% IN2025' or device_model like '% IN2023'))
    or (coalesce(sdk_int, -1) in (30,33,35) and (device_model = 'Pixel 8 Pro' or device_model like '% Pixel 8 Pro'))
    or device_model in ('HRY-LX1T','A0001') or device_model like '% HRY-LX1T' or device_model like '% A0001'
    or device_model ilike 'sdk_gphone%' or device_model ilike '% sdk_gphone%' or device_model ilike 'generic%' or device_model ilike '% generic%'
    or device_model ilike '%emulator%' or device_model ilike 'QEMU%' or device_model ilike '% QEMU%'));
revoke all on public.app_feedback_real from anon, authenticated;
comment on view public.app_feedback_real is 'app_feedback without robots, Test Lab, debug builds and .prtest/.debug/.dev packages (2026-12-25).';
notify pgrst, 'reload schema';
