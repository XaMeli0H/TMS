-- The notification sweep schedule of a cloud project (docs/deployment.md, section 4).
-- Not a migration: it needs the app's address and the cron secret, which differ per
-- environment. Run it after supabase/cloud/schedule-sync.sql, whose Vault secrets
-- (tms_app_url, tms_cron_secret) it reads; it stores no secret of its own.
--
-- Run as the project's `postgres` role:
--   psql "$CLOUD_DB_URL" -f supabase/cloud/schedule-notifications.sql
-- It can be run again: the job is replaced, never doubled.

\set ON_ERROR_STOP on

create extension if not exists pg_cron;
create extension if not exists pg_net;

select count(*) = 2 as secrets_ok from vault.secrets where name in ('tms_cron_secret', 'tms_app_url') \gset
\if :secrets_ok
\else
  \echo 'run supabase/cloud/schedule-sync.sql first: it stores the app address and the cron secret'
  \quit
\endif

select cron.unschedule(jobid) from cron.job where jobname = 'tms-notification-sweep';

-- Once a minute (the shortest pg_cron step); the database claims each room for 55 seconds,
-- so a late or doubled call is refused there.
select cron.schedule(
  'tms-notification-sweep',
  '* * * * *',
  $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'tms_app_url') || '/api/notifications/sweep',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'tms_cron_secret')),
    timeout_milliseconds := 55000
  );
  $job$
) is not null as scheduled;
