# Nightly backup of the files in Storage (decision 169, 2026-11-29)

## Intent

The nightly backup (`.github/workflows/backup.yml`) dumps the database only:
the files in Supabase Storage have no copy. That already covers load documents
(BOLs, PODs); with migration 0035 the files of trucks, trailers, accidents and
the company go there too (insurance certificates, W-9s, police reports, repair
estimates), papers that are hard to get again. The owner's call (decision 169):
add an encrypted copy of the files to the same nightly GitHub Actions backup
**before 0035 is released**, within GitHub's free limits, with one more
repository secret.

## Goals

- A second job, `files`, in `backup.yml` (same schedule, same manual trigger,
  independent of the dump job):
  1. lists every object of the buckets `load-documents` and `room-files` from
     the database (`storage.objects`: bucket, name, size, type), through the
     same `postgres:17` image and `CLOUD_DB_URL` the dump uses;
  2. downloads each object with the service key and checks its size against
     the listing; any failed or short download fails the job (after the rest
     are tried);
  3. packs the files and the listing (`manifest.tsv`) into one tar, encrypts
     it with `gpg` AES256 and `BACKUP_PASSPHRASE`, as the dump is;
  4. checks GitHub's free storage (below), then keeps the archive as an
     artifact for **3 days**.
- **Storage guard.** GitHub Free includes 500 MB of artifact storage (shared
  with Packages, accrued over the month). Before the upload the job adds the
  sizes of the repository's unexpired artifacts to this archive's; above
  **400 MB** it uploads nothing and fails with the sizes and the next step, so
  the files never crowd out the database dumps. GitHub mails a failed
  scheduled run to the person who last changed the schedule.
- **Restore.** A script checks an unpacked archive against its manifest and,
  with `--upload`, puts the files back into a project (never overwriting an
  object that is there). The workflow header and `docs/deployment.md` give the
  steps, as they do for the dump.
- `docs/deployment.md`: the Backups paragraph (files are backed up, for how
  long, the guard, restore), and the 0033–0035 note: before 0035 goes out the
  secret is set and one manual run of the workflow is green.

## Non-goals

- No other store (Cloudflare R2, Backblaze B2, Google Drive) now. When the
  guard trips, the files have outgrown GitHub's free storage and the next step
  is one of those (a new account and keys: an owner decision then).
- No incremental copies, no history beyond 3 days: the copy is for losing the
  project or a bucket, not for old versions (the app never overwrites a file).
- The `imports` bucket is not copied: it holds the source files of imports,
  which the person who imported still has (coordinator's call).

## Constraints

- One new repository secret, `CLOUD_SERVICE_ROLE_KEY` (the production service
  key, as the app's `SUPABASE_SERVICE_ROLE_KEY`). The project URL is
  `https://<ref>.supabase.co`, the ref read from `CLOUD_DB_URL` (both the
  direct and the pooler connection strings carry it); a repository variable
  `CLOUD_SUPABASE_URL`, when set, wins (coordinator's call: keeps it to one
  secret).
- Nothing secret is printed; the logs show counts and sizes, not object names.
- No new dependency: the scripts use `@supabase/supabase-js` as installed by
  `npm ci --omit=dev --ignore-scripts` from the lockfile.
- Object names come from the database and become file paths: a name that
  could leave the backup folder (`..`, a leading `/`, a backslash, control
  characters) is refused.
- AGENTS.md: scripts make their own service client from the environment
  (scripts/ may); no commits.

## Approaches

1. **Database listing, service-key downloads, tar and gpg into an artifact**
   (chosen): the dump job's tools and secrets plus one key; the listing is
   exact and carries the sizes to check against.
2. Supabase's S3 protocol with `aws s3 sync`: two new secrets (access key and
   secret), S3 access switched on in the project, and no size check against
   the database.
3. A free store with more room (R2 or B2, `rclone` with encryption): grows to
   gigabytes, but needs a new account and keys now; it is the step after the
   guard trips.

## Left to the builder

Concurrency and retries of the downloads, exact log lines, how the tests drive
the scripts, the local check against the local stack.
