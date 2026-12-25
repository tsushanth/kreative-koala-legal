-- Rollback of 20261225_app_feedback_device_columns.sql. Roll the Worker back FIRST (it writes these columns; PostgREST would
-- refuse its inserts once they are gone), then run this with the Management API. Drops the stored device fields (not recoverable).
drop view if exists public.app_feedback_real;
alter table public.app_feedback drop column if exists device_model;
alter table public.app_feedback drop column if exists sdk_int;
alter table public.app_feedback drop column if exists installer;
alter table public.app_feedback drop column if exists is_test_lab;
alter table public.app_feedback drop column if exists robot_suspect;
alter table public.app_feedback drop column if exists prtest;
notify pgrst, 'reload schema';
