-- Rollback of 20261229_app_feedback_ctx.sql. Roll the Worker back first (it would otherwise send columns that no longer exist
-- and lose answers), then run this with the Management API. Drops the stored context (not recoverable).
-- The view must be rebuilt without the columns: drop it first, drop the columns, then recreate it (same filter).
drop view if exists public.app_feedback_real;
drop index if exists public.app_feedback_install_hash_idx;
alter table public.app_feedback drop column if exists install_hash;
alter table public.app_feedback drop column if exists ctx;

create view public.app_feedback_real with (security_invoker = on) as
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
