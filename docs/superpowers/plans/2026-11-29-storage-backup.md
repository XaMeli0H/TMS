# Nightly backup of the files in Storage — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The nightly Backup workflow also keeps an encrypted copy of every file in the `load-documents` and `room-files` buckets, within GitHub's free storage, with a script that restores it.

**Architecture:** A second job in `.github/workflows/backup.yml` lists the objects from `storage.objects` (psql in `postgres:17`, as the dump), downloads them with the service key through `scripts/backup-storage.mjs`, packs `manifest.tsv` and `files/` into a tar encrypted with gpg, checks the repository's artifact storage against a 400 MB cap and keeps the archive for 3 days. `scripts/restore-storage.mjs` checks an unpacked archive and, with `--upload`, puts the files back. Pure helpers live in `scripts/storage-backup-lib.mjs` and are tested by vitest.

**Tech Stack:** GitHub Actions (bash, gpg, gh), Node 24 ESM scripts, `@supabase/supabase-js` 2.119.0 (already a dependency), vitest.

**Spec:** `docs/superpowers/specs/2026-11-29-storage-backup-design.md` (approved, decision 169).

## Global Constraints

- No commits, no pushes (AGENTS.md). No `rm -r`, `git clean`, `git restore` or other deleting commands on your machine: leave scratch files in `$TMPDIR`.
- No new dependency. The scripts import only Node built-ins, `@supabase/supabase-js` and `./storage-backup-lib.mjs`.
- Buckets copied: exactly `load-documents` and `room-files`. `imports` is deliberately not copied.
- Archive retention: `retention-days: 3`. Storage cap: `400 * 1024 * 1024` bytes for the repository's unexpired artifacts plus the new archive; over the cap nothing is uploaded and the job fails.
- One new repository secret: `CLOUD_SERVICE_ROLE_KEY`. Project URL: the repository variable `CLOUD_SUPABASE_URL` when set, else `https://<ref>.supabase.co` with the 20-character ref read from `CLOUD_DB_URL` (`postgres.<ref>` user of the pooler, or host `db.<ref>.supabase.co`).
- Logs carry counts and sizes only: never a secret, a URL with a token, or an object name.
- Object names become file paths: refuse any name that is empty, longer than 1024 characters, starts with `/`, contains `\`, a control character, an empty segment (`//`), or a `.` or `..` segment.
- English in code, comments and log lines; the owner reads `docs/deployment.md` (English, like the rest of it).

## Review Focus

1. A name such as `../x`, `a/../../x` or `/etc/x` in the manifest must stop the script before anything is written outside `files/`.
2. A failed or short download must make `backup-storage.mjs` exit 1 after trying the others, so the workflow never keeps a silently partial copy.
3. Empty buckets are normal (a new project): `objects: 0` and exit 0; the tar still holds `manifest.tsv`.
4. The guard sums only unexpired artifacts across all pages and refuses before `upload-artifact` runs.
5. `restore-storage.mjs --upload` never overwrites (`upsert: false`); an object already there is counted, not failed.

---

### Task S1: files backup scripts, the workflow job and the docs

**Files:**
- Create: `scripts/storage-backup-lib.mjs`
- Create: `scripts/backup-storage.mjs`
- Create: `scripts/restore-storage.mjs`
- Create: `src/lib/qa/storage-backup.test.ts`
- Modify: `.github/workflows/backup.yml` (header comment and a new job `files`)
- Modify: `docs/deployment.md` (section 1a "Backups" paragraph; section 1's `0033`–`0035` note, its last sentences)

**Interfaces:**
- Produces (`scripts/storage-backup-lib.mjs`):
  - `export const BACKUP_BUCKETS = ["load-documents", "room-files"]` (frozen).
  - `export const NOT_BACKED_UP_BUCKETS = ["imports"]` (frozen).
  - `export function parseManifest(text: string): { bucket: string, name: string, size: number | null, mimetype: string | null }[]` — one row per non-empty line, 4 tab-separated columns `bucket`, `name`, `size`, `mimetype` (psql `-At -F '\t'` output; empty column = null; size must be digits when present). Throws `Error("manifest line <n>: <reason>")` for a wrong column count, a bucket outside `BACKUP_BUCKETS`, a non-digit size, an unsafe name, or a repeated bucket/name.
  - `export function objectFilePath(bucket: string, name: string): string` — `files/<bucket>/<name>` (POSIX separators) after the name rules of Global Constraints; throws `Error("unsafe object name")` otherwise.
  - `export function projectUrl(env: { CLOUD_SUPABASE_URL?: string, CLOUD_DB_URL?: string }): string` — the variable when set (trailing `/` dropped), else `https://<ref>.supabase.co`; throws `Error("project ref not found in CLOUD_DB_URL")`.
  - `export function summary(counts: Record<string, number>): string` — `"objects: 3 · bytes: 1200 · failed: 0"` style, keys in insertion order.
- `scripts/backup-storage.mjs <root>`: reads `<root>/manifest.tsv`, writes each object to `<root>/<objectFilePath(...)>`, env `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`; prints one summary line `objects · bytes · unchecked sizes · failed`; exit 1 when a variable is missing, the manifest is refused, or any object failed.
- `scripts/restore-storage.mjs <root> [--upload]`: reads `<root>/manifest.tsv`, checks every file (exists, size when known); prints `objects · in the archive · missing · wrong size`; with `--upload` also `uploaded · already there · failed` (upload `upsert: false`, `contentType` from the manifest; storage's "already exists" answer counts as already there). Exit 1 on missing, wrong size or failed. Same env as the backup script.

- [ ] **Step 1: Write the failing tests** in `src/lib/qa/storage-backup.test.ts` (import from `../../../scripts/storage-backup-lib.mjs`, as `src/lib/telematics/sync-script.test.ts` imports `scripts/telematics-sync-lines.mjs`):
  - `parseManifest` reads `"room-files\t<org>/truck/<id>/<file>.pdf\t142\tapplication/pdf\n"` into `{ bucket: "room-files", name, size: 142, mimetype: "application/pdf" }`; an empty size or type column reads as `null`; blank lines are skipped; a trailing newline is fine.
  - `parseManifest` throws with `manifest line 2:` for: 3 columns; bucket `imports`; size `12a`; name `a/../b`; the same bucket and name twice.
  - `objectFilePath("load-documents", "<org>/<load>/<file>.jpg")` is `"files/load-documents/<org>/<load>/<file>.jpg"`; it throws for `""`, `"/x"`, `"../x"`, `"a/../../x"`, `"a//b"`, `"a/./b"`, `"a\\b"`, `"a\u0000b"`, and a 1025-character name.
  - `projectUrl`: `{ CLOUD_SUPABASE_URL: "https://x.example/" }` → `"https://x.example"`; a pooler URL `postgresql://postgres.abcdefghijklmnopqrst:pw@aws-0-us-east-1.pooler.supabase.com:6543/postgres` → `"https://abcdefghijklmnopqrst.supabase.co"`; a direct URL `postgresql://postgres:pw@db.abcdefghijklmnopqrst.supabase.co:5432/postgres` → the same; `{}` and an unrelated host throw.
  - `summary({ objects: 3, bytes: 1200, failed: 0 })` is `"objects: 3 · bytes: 1200 · failed: 0"`.
  - Every bucket created by a migration (`insert into storage.buckets (id, …) values ('<id>'` in `supabase/migrations/*.sql`) is in exactly one of `BACKUP_BUCKETS` and `NOT_BACKED_UP_BUCKETS` (a new bucket forces the choice).
  - `.github/workflows/backup.yml` holds a job `files:` whose text has `retention-days: 3`, `400 * 1024 * 1024`, `actions: read`, `CLOUD_SERVICE_ROLE_KEY`, `scripts/backup-storage.mjs`, and a `bucket_id in (...)` list equal to `BACKUP_BUCKETS` in order; the dump job still has `retention-days: 30`.

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run --maxWorkers=2 src/lib/qa/storage-backup.test.ts`
Expected: FAIL (the module does not exist).

- [ ] **Step 3: Write `scripts/storage-backup-lib.mjs`** with the signatures above (plain ESM JavaScript with JSDoc types, no TypeScript syntax).

- [ ] **Step 4: Write `scripts/backup-storage.mjs` and `scripts/restore-storage.mjs`** (top-level `await`; service client `createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })`; downloads 4 at a time, each tried up to 3 times with a pause of 1 s then 3 s; parent folders made with `mkdir({ recursive: true })`; a size is checked when the manifest has one).

- [ ] **Step 5: Add the job `files` to `.github/workflows/backup.yml`** and extend the header's restore lines. The job, with these exact values:

```yaml
  files:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    permissions:
      contents: read
      actions: read
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      - uses: actions/setup-node@v4
        with:
          node-version: 24
          cache: npm
      - name: Install the Supabase client
        run: npm ci --omit=dev --ignore-scripts --no-audit --no-fund
      - name: List, download and encrypt
        env:
          CLOUD_DB_URL: ${{ secrets.CLOUD_DB_URL }}
          CLOUD_SERVICE_ROLE_KEY: ${{ secrets.CLOUD_SERVICE_ROLE_KEY }}
          CLOUD_SUPABASE_URL: ${{ vars.CLOUD_SUPABASE_URL }}
          BACKUP_PASSPHRASE: ${{ secrets.BACKUP_PASSPHRASE }}
        run: |
          set -euo pipefail
          test -n "$CLOUD_DB_URL" && test -n "$CLOUD_SERVICE_ROLE_KEY" && test -n "$BACKUP_PASSPHRASE"
          stamp="$(date -u +%Y%m%d-%H%M)"
          mkdir -p backup
          docker run --rm -e PGURL="$CLOUD_DB_URL" postgres:17 \
            psql "$PGURL" -v ON_ERROR_STOP=1 -At -F "$(printf '\t')" -c \
            "select bucket_id, name, coalesce(metadata->>'size', ''), coalesce(metadata->>'mimetype', '') from storage.objects where bucket_id in ('load-documents', 'room-files') order by bucket_id, name" \
            > backup/manifest.tsv
          SUPABASE_URL="$(node -e 'import("./scripts/storage-backup-lib.mjs").then((m) => process.stdout.write(m.projectUrl(process.env)))')" \
          SUPABASE_SERVICE_ROLE_KEY="$CLOUD_SERVICE_ROLE_KEY" \
            node scripts/backup-storage.mjs backup
          tar -cf files.tar -C backup manifest.tsv $(test -d backup/files && echo files)
          gpg --batch --yes --pinentry-mode loopback --passphrase "$BACKUP_PASSPHRASE" --symmetric --cipher-algo AES256 -o "tms-files-$stamp.tar.gpg" files.tar
          rm -rf backup files.tar
      - name: Check GitHub's free storage
        env:
          GH_TOKEN: ${{ github.token }}
        run: |
          set -euo pipefail
          live=$(gh api --paginate "repos/$GITHUB_REPOSITORY/actions/artifacts?per_page=100" --jq '[.artifacts[] | select(.expired | not) | .size_in_bytes] | add // 0' | awk '{ s += $1 } END { print s + 0 }')
          new=$(stat -c %s tms-files-*.tar.gpg)
          cap=$((400 * 1024 * 1024))
          echo "artifacts kept now: $((live / 1048576)) MB; this files backup: $((new / 1048576)) MB; cap: 400 MB"
          if [ $((live + new)) -gt "$cap" ]; then
            echo "::error::The files backup would take GitHub's free storage past 400 MB. Nothing was uploaded; the files need another store (docs/deployment.md, section 1a)."
            exit 1
          fi
      - name: Keep for 3 days
        uses: actions/upload-artifact@v4
        with:
          name: tms-files-${{ github.run_id }}
          path: tms-files-*.tar.gpg
          retention-days: 3
          if-no-files-found: error
          compression-level: 0
```

The header gains, after the dump's restore lines: the files archive's restore (`gpg … -d tms-files-*.tar.gpg > files.tar`, `mkdir r && tar -xf files.tar -C r`, `SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… node scripts/restore-storage.mjs r` to check, then the same with `--upload`), and the line "Files in Storage" changes from "NOT in this backup" to "are in the job `files` (3 days)".

- [ ] **Step 6: Update `docs/deployment.md`.** Section 1a, the Backups paragraph: the files of `load-documents` and `room-files` are copied every night by the job `files`, encrypted with the same passphrase, kept 3 days; the 400 MB guard and what its failure means (move the files copy to a store with more room, an owner decision); `imports` is not copied and why; the restore steps; the secret `CLOUD_SERVICE_ROLE_KEY` and the optional variable `CLOUD_SUPABASE_URL`; the guard counts this repository's artifacts only (other private repositories of the account share the 500 MB). Section 1, the `0033`–`0035` note: replace the sentence on the storage backup gap with "Before this release: the repository secret `CLOUD_SERVICE_ROLE_KEY` is set and one manual run of the Backup workflow (both jobs) is green."

- [ ] **Step 7: Run the tests and the checks**

Run: `npx vitest run --maxWorkers=2 src/lib/qa/storage-backup.test.ts` — Expected: PASS.
Run: `npx eslint scripts/storage-backup-lib.mjs scripts/backup-storage.mjs scripts/restore-storage.mjs src/lib/qa/storage-backup.test.ts` — Expected: no problems.
Run: `npx tsc --noEmit` — Expected: exit 0.
Run: `node --check scripts/backup-storage.mjs && node --check scripts/restore-storage.mjs` — Expected: no output.

- [ ] **Step 8: Check the scripts against the local stack** (shared local database: read only; Storage: downloads only, and uploads that storage refuses as already there):
  1. Write the manifest of the local stack: `node -e` with `pg` from `/tmp/claude-501/pgtool/node_modules` (CommonJS `require` with `NODE_PATH=/tmp/claude-501/pgtool/node_modules`), connection `postgresql://postgres:postgres@127.0.0.1:55322/postgres`, `begin read only`, the workflow's select, rows joined by tabs into `$TMPDIR/sb/manifest.tsv`.
  2. `SUPABASE_URL=http://127.0.0.1:55321 SUPABASE_SERVICE_ROLE_KEY=<from .env.local> node scripts/backup-storage.mjs "$TMPDIR/sb"` — Expected: `failed: 0` and the object count of the manifest (read the key from `.env.local` inside the command; never print it).
  3. `tar -cf "$TMPDIR/sb.tar" -C "$TMPDIR/sb" manifest.tsv files`, `mkdir -p "$TMPDIR/sb-r" && tar -xf "$TMPDIR/sb.tar" -C "$TMPDIR/sb-r"`, then `node scripts/restore-storage.mjs "$TMPDIR/sb-r"` — Expected: missing 0, wrong size 0.
  4. `node scripts/restore-storage.mjs "$TMPDIR/sb-r" --upload` against the local stack — Expected: uploaded 0, already there = objects, failed 0.
  5. A manifest line with the name `../escape.txt` makes `backup-storage.mjs` exit 1 and write nothing outside `$TMPDIR/sb`.

- [ ] **Step 9: Report** (no commit): changed paths, test and check output, the local check's summary lines.
