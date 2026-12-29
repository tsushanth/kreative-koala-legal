-- public.app_feedback answer context (2026-12-29, owner request; privacy approval granted by the owner's standing rule).
-- Supabase project mlofjzlmncgnhxbiuemf. Apply with the Management API (POST /v1/projects/<ref>/database/query) BEFORE the
-- Worker change (src/feedback.mjs) that writes these columns goes live. Idempotent.
-- Data change: a Yes / No may now keep what the person just did in the app: action ids, outcomes (ok/failed/cancelled), error
-- codes, waits in seconds, counts, minutes since install, session number, network type, version code, recent action ids, and
-- install_hash (sha256 of a random id generated on the phone; not Android ID, an advertising id or an account). Never text,
-- content, a name or an email. All nullable: older app versions send none and keep working.
-- Rollback: 20261229_app_feedback_ctx.rollback.sql (after the Worker is rolled back).

alter table public.app_feedback add column if not exists ctx jsonb check (ctx is null or (jsonb_typeof(ctx) = 'object' and octet_length(ctx::text) <= 4096));
alter table public.app_feedback add column if not exists install_hash text check (install_hash is null or install_hash ~ '^[0-9a-f]{32}$');
create index if not exists app_feedback_install_hash_idx on public.app_feedback (install_hash) where install_hash is not null;
comment on column public.app_feedback.ctx is 'Yes/No context from RatingKit-Android :enjoy SessionTrail (ids, outcomes, counts, timings). Null = none sent.';
comment on column public.app_feedback.install_hash is 'ctx.install_hash: sha256 of a random on-phone id (32 hex), for joining an install''s answers and failures.';

-- Re-expand the view's select * so it carries the new columns (same filter as 20261225_app_feedback_device_columns.sql).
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
