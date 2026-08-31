# Deploying to Fly.io

One Fly app, two process groups from the same image:

- **web** — `next start`, the dashboard + API + `/ical/*` feeds, behind the Fly
  HTTPS proxy on `/healthz`.
- **worker** — the always-on sync loop.

Migrations run once per deploy via `fly.toml` → `[deploy].release_command =
"npx prisma migrate deploy"`. No Caddy — the Fly proxy terminates TLS.

Config lives in **`fly.toml`** at the repo root. Set `app`, `primary_region`,
and keep `[env].APP_URL` matching the app name.

---

## One-time setup

Run from the repo root. Replace `cottage-woodside-sync` with your app name and
`fra` with your region everywhere (and in `fly.toml`).

### 1. Create the app

```bash
fly apps create cottage-woodside-sync
```

Registers the (globally unique) name. If it's taken, pick another and update
`app` + `APP_URL` in `fly.toml`.

### 2. Create Postgres

```bash
fly postgres create --name woodside-db --region fra --vm-size shared-cpu-1x --volume-size 3 --initial-cluster-size 1
```

Creates a small single-node Postgres app. Save the credentials it prints
(they're also recoverable, but keep them).

### 3. Attach Postgres to the app

```bash
fly postgres attach woodside-db --app cottage-woodside-sync
```

Creates a database + user for the app and sets the `DATABASE_URL` **secret**
automatically (an internal `...flycast:5432` URL — no SSL config needed).

> If `prisma migrate deploy` later complains about the schema, append
> `?schema=public`: `fly secrets set DATABASE_URL="$(fly secrets ... )?schema=public"`.

### 4. Set the app secrets

Generate locally (needs the repo + Node):

```bash
npm run gen-secrets                       # AUTH_SECRET, ENCRYPTION_KEY, CRON_SECRET
npm run hash-password -- 'your-admin-password'
```

Then:

```bash
fly secrets set \
  AUTH_SECRET='...' \
  ENCRYPTION_KEY='...' \
  CRON_SECRET='...' \
  ADMIN_EMAIL='you@example.com' \
  ADMIN_PASSWORD_HASH='...' \
  --app cottage-woodside-sync
```

- `ENCRYPTION_KEY` is **permanent** — it decrypts every stored feed URL.
- `ADMIN_*` are only read by the one-time seed (step 6); you can `fly secrets
  unset` them afterwards.

### 5. Deploy

```bash
fly deploy
```

Builds the image, runs `npx prisma migrate deploy` in a temporary machine, then
starts one `web` and one `worker` machine. First build is slow (~3–5 min).

### 6. Seed the admin + room/listing skeleton (once)

```bash
fly ssh console --app cottage-woodside-sync --command "npm run db:seed"
```

Idempotent. Creates the admin user and the 5-room / 12-listing skeleton with
placeholder iCal URLs.

### 7. Verify

```bash
fly status --app cottage-woodside-sync          # web + worker machines running
curl -fsS https://cottage-woodside-sync.fly.dev/healthz    # -> ok
fly logs --app cottage-woodside-sync            # look for "worker starting"
fly open --app cottage-woodside-sync            # sign in
```

### 8. Wire up the calendars

In **Settings → Listings**, replace each placeholder import URL with the real
Airbnb / Booking.com export URL, then paste each listing's outbound feed URL
into the matching platform's calendar-import slot.

---

## Day-to-day

| Task | Command |
|---|---|
| Ship a new version | `git pull && fly deploy` (migrations run automatically) |
| Tail logs | `fly logs --app cottage-woodside-sync` |
| Shell in | `fly ssh console --app cottage-woodside-sync` |
| Force a resync (due feeds) | `curl -fsS -m 300 -X POST -H "Authorization: Bearer <CRON_SECRET>" https://<app>.fly.dev/api/cron/sync` — or the dashboard's **Sync all now** |
| Scale web memory | `fly scale memory 1024 --process-group web` |
| Restart the worker | `fly machine restart <worker-machine-id>` |

## Backups

Fly Postgres takes **daily volume snapshots** automatically
(`fly volumes snapshots list <volume-id>`; restore by creating a volume from a
snapshot). For an explicit dump:

```bash
fly ssh console --app woodside-db --command \
  "pg_dump -Fc -U postgres cottage_woodside_sync" > woodside-$(date -u +%Y%m%d).dump
```

## Custom domain

```bash
fly certs add sync.yourdomain.com --app cottage-woodside-sync
# add the AAAA/A + CNAME records it prints, then:
fly secrets set APP_URL="https://sync.yourdomain.com" --app cottage-woodside-sync
```

(Also update `APP_URL` in `fly.toml` so the next `fly deploy` keeps it.)

## Cost sketch

`shared-cpu-1x` 512 MB web + 256 MB worker + a `shared-cpu-1x` Postgres with a
3 GB volume — roughly a few USD/month. Tune with `fly scale`.
