# Demo data and the first platform admin

## Locally

1. Start the stack and write `.env.local`: `npm run db:start`, then `npm run env:local`.
2. Empty the database and fill it with demo data: `npm run db:reset && npm run seed`.
3. Start the app (`npm run dev`) and sign in at http://localhost:3200/login.

`npm run seed` only runs against the local stack, and only when `.env.local` points at the stack `npm run db:*` acts on (this checkout's `supabase/config.toml`, or `SUPABASE_WORKDIR`): `scripts/check-stack.ts` runs first and stops on a mismatch. Running it again creates nothing. If someone changed a demo account's rights, archived a demo room or locked an account with an invite link, it puts that back and lists what it restored. A password changed in the app is not restored: run `npm run db:reset && npm run seed` for a clean start.

### Master data

The second step (`scripts/seed-steps/master-data.ts`, data in `scripts/seed-data/master-data.ts`) fills both rooms with fictional fleet and company data. Every row goes through the same form validation as the screens. Dates are counted from the room's today, so expiry warnings stay current.

| Demo Carrier | Content |
| --- | --- |
| Trucks `1031`–`1044` | 10 active, then 1 each needs repair, out of service, on hold, for sale. `1031` inspection expired; `1033` and `1035` due within 30 days |
| Trailers `27721`–`27736` | 14 dry vans (53 ft), 1 reefer, 1 flatbed; 13 active, 1 needs repair, 1 inactive, 1 for sale |
| Teams | Team North (manager: the dispatcher), Team South (manager: the owner) |
| Drivers `D-101`–`D-112` | 9 active, `D-110` pre-hire, `D-111` suspended (CDL expired), `D-112` terminated; `D-104`'s medical card due within 30 days |
| Equipment | `D-101`–`D-109` hold trucks `1031`–`1039` and trailers `27721`–`27729`; 4 earlier periods; truck `1040` is free |
| Customers | 12: 9 active, 1 potential, 1 inactive, 1 do not use (MC and DOT numbers are made up) |
| Places | 25 facilities across the US with coordinates; El Paso is Mountain time; one banned |

Other Carrier has trucks `1041` and `1042` and driver `D-101`, the demo room's numbers on purpose (numbers are unique per room only).

Running it again creates nothing. Rows are matched by unit number, driver number or name within the room, and an existing row is never changed: edits made in the app stay. A seeded row someone archived stays archived (the seed says so) and is not created again. Equipment history is written only for a driver who has none.

## End-to-end checks

`npm run e2e` checks the stack first, then resets and seeds the local database, builds the app and runs Playwright. `npm run qa` ends with it. Two environment variables:

- `E2E_PORT` (default 3200): the port the app under test is built for and started on. Use another one when this checkout's port is taken, for example by another worktree.
- `E2E_REUSE_SERVER=1`: test a server you already started on that port from this tree. Without it, a busy port fails the run instead of testing a server of unknown age.

All demo accounts use the password `tms-demo-2026`. It is for the local stack only.

| Account | Who | Room and rights |
| --- | --- | --- |
| `admin@tms.local` | Platform admin | No room. Sees Platform › Rooms and can enter any room |
| `owner@demo.tms.local` | Owner | Demo Carrier: owner, full access |
| `dispatch@demo.tms.local` | Dispatcher | Demo Carrier: edit on Loads, Live map, Customers, Places, Drivers, Trucks and Trailers |
| `accounting@demo.tms.local` | Accounting | Demo Carrier: view on Loads and Customers |
| `nomodules@demo.tms.local` | No rights | Demo Carrier: member with no module rights |
| `owner@other.tms.local` | Owner | Other Carrier: owner, full access |

Both rooms use the Central time zone (America/Chicago) and have every module switched on. All names and addresses are made up.

## The first platform admin of a deployment

A new deployment has no users. Create the first platform admin with the service key of that project:

```sh
NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=<service key> \
PLATFORM_ADMIN_EMAIL=<your email> \
PLATFORM_ADMIN_PASSWORD=<at least 10 characters> \
npm run bootstrap:platform-admin -- --confirm-host <project>.supabase.co
```

- The script prints the target host first. For anything that is not the local stack, it does nothing unless you confirm that exact host: `--confirm-host <host>` or `BOOTSTRAP_PLATFORM_ADMIN_CONFIRM=<host>`. A confirmation that names a different host is refused. There is no `--yes`.
- If the email has no account yet, it creates one with that password and makes it a platform admin.
- If the account exists, it makes it a platform admin and keeps its password. Add `--reset-password` to set the password from `PLATFORM_ADMIN_PASSWORD`; this also unlocks an account that was waiting on an invite link.
- Running it again changes nothing and says so. It never prints the password.
- If it created the account (or set its password) but could not make it a platform admin, it says so: the account exists now. Run it again without `--reset-password` to finish.
- `PLATFORM_ADMIN_NAME` is optional and sets the profile name of a new account.

Then sign in and create the first room under Platform › Rooms.
