-- The telematics sync schedule of a cloud project (docs/deployment.md, section 4).
-- Not a migration: the app's address and the secret differ per environment, and
-- the local stack is swept by `npm run telematics:sync`.
--
-- Run as the project's `postgres` role with two psql variables:
--   psql "$CLOUD_DB_URL" -v app_url=https://<app address> -v cron_secret=<CRON_SECRET> -f supabase/cloud/schedule-sync.sql
-- It can be run again: the secret and the job are replaced, never doubled.
--
-- The secret is kept in Vault and read by the job at run time, so neither
-- cron.job nor the job's log holds it. Keep log_statement at `ddl` or `none`
-- (section 5): with `all` this script's own statements would be logged.

\set ON_ERROR_STOP on

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- psql does not substitute variables inside a dollar-quoted block, so the checks are plain selects.
select :'app_url' ~ '^https://[^/]+$' as url_ok, length(:'cron_secret') >= 32 as secret_ok \gset
\if :url_ok
\else
  \echo 'app_url must be https://host without a trailing slash'
  \quit
\endif
\if :secret_ok
\else
  \echo 'cron_secret must be at least 32 characters'
  \quit
\endif

delete from vault.secrets where name in ('tms_cron_secret', 'tms_app_url');
select vault.create_secret(:'cron_secret', 'tms_cron_secret', 'Bearer key of /api/telematics/sync') is not null as secret_stored;
select vault.create_secret(:'app_url', 'tms_app_url', 'Public address of the app') is not null as address_stored;

select cron.unschedule(jobid) from cron.job where jobname = 'tms-telematics-sync';

-- Once a minute; the database claims each room for 55 seconds, so a late or doubled call is refused there.
select cron.schedule(
  'tms-telematics-sync',
  '* * * * *',
  $job$
  select net.http_get(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'tms_app_url') || '/api/telematics/sync',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'tms_cron_secret')),
    timeout_milliseconds := 55000
  );
  $job$
) is not null as scheduled;
