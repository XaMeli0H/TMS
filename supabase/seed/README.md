# Demo data and the first platform admin

## Locally

1. Start the stack and write `.env.local`: `npm run db:start`, then `npm run env:local`.
2. Empty the database and fill it with demo data: `npm run db:reset && npm run seed`.
3. Start the app (`npm run dev`) and sign in at http://localhost:3200/login.

`npm run seed` only runs against the local stack. Running it again creates nothing. If someone changed a demo account's rights, archived a demo room or locked an account with an invite link, it puts that back and lists what it restored. A password changed in the app is not restored: run `npm run db:reset && npm run seed` for a clean start.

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

A new deployment has no users. Apply the settings in `docs/deployment.md` first, then create the first platform admin with the service key of that project:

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
