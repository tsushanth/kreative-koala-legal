-- outreach_suppressions: per-app scope (owner decision 2026-12-18).
-- Project: SummaryAI Supabase (mlofjzlmncgnhxbiuemf). Applied through the Management API on 2026-12-18.
--
-- * Every existing row becomes scope 'all' (global) through the column default: nobody is re-subscribed.
-- * New rows: scope 'all' (global) or a two-letter list id (that app only, e.g. 'sa', 'mm').
-- * Writers that do not send scope (Resend webhook bounces/complaints, the old per-app Workers, MeetingMind
--   send-promo) keep writing global rows. None of them uses on_conflict=email, so the new key does not break them.
-- * Readers that ignore scope treat any row as suppressed: that over-suppresses, which is the safe direction.
-- * No rows are deleted or updated.
begin;
alter table public.outreach_suppressions add column if not exists scope text not null default 'all';
alter table public.outreach_suppressions add constraint outreach_suppressions_scope_check
  check (scope = 'all' or scope ~ '^[a-z]{2}$');
alter table public.outreach_suppressions drop constraint outreach_suppressions_pkey;
alter table public.outreach_suppressions add constraint outreach_suppressions_pkey primary key (email, scope);
comment on column public.outreach_suppressions.scope is
  'all = every app (global); a list id (sa, mm, vb, ...) = that app only. Senders suppress an address when scope is all or equals their list id.';
commit;
