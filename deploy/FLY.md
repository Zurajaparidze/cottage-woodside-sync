# Deploying to Fly.io

One Fly app, one process group from the same image:

- **web** — `next start`, the dashboard + API + `/ical/*` feeds, behind the Fly
  HTTPS proxy on `/healthz`. Auto-stops when idle, auto-starts on the next
  request.

There is **no always-on worker machine**. Sync passes are triggered by an
external scheduler that calls `POST /api/cron/sync` (bearer `CRON_SECRET`)
every 15–30 minutes — see [Scheduling sync passes](#scheduling-sync-passes).
Airbnb / Booking.com only re-poll imported calendars every 2–4 hours, so a
15–30 min cadence loses nothing.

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
starts one `web` machine. First build is slow (~3–5 min).

> **Migrating from the old two-machine layout:** if a `worker` process group is
> still deployed, remove it before/after this deploy:
> `fly machine list --app cottage-woodside-sync` then
> `fly machine destroy <worker-machine-id> --force`. `fly deploy` will not
> delete a process group that machines still reference.

### 6. Seed the admin + room/listing skeleton (once)

```bash
fly ssh console --app cottage-woodside-sync --command "npm run db:seed"
```

Idempotent. Creates the admin user and the 5-room / 12-listing skeleton with
placeholder iCal URLs.

### 7. Verify

```bash
fly status --app cottage-woodside-sync          # one web machine (started or stopped)
curl -fsS https://cottage-woodside-sync.fly.dev/healthz    # -> ok (wakes the machine)
fly logs --app cottage-woodside-sync            # watch a request wake it, then it stops
fly open --app cottage-woodside-sync            # sign in
```

After a minute or two of no traffic the machine should auto-stop — `fly logs`
prints `Pausing machine` / `machine started` lines as the proxy sleeps and
wakes it. That is the cost saving working as intended.

### 8. Wire up the calendars

In **Settings → Listings**, replace each placeholder import URL with the real
Airbnb / Booking.com export URL, then paste each listing's outbound feed URL
into the matching platform's calendar-import slot.

---

## Scheduling sync passes

`POST /api/cron/sync` runs one sync pass over every feed whose `nextFetchAt` is
due, then returns. It is protected by the `CRON_SECRET` bearer token. Pick
**one** external scheduler to call it every 15–30 minutes. The request must
stay open until the pass finishes — do not make it fire-and-forget, or Fly may
stop the machine mid-pass.

Responses: **200** = pass ran (or nothing was due), **409** = another pass held
the `SyncLock` (harmless, the next tick covers it), **401** = wrong/missing
token. Configure the scheduler to treat 200 and 409 as success.

### Option A — GitHub Actions (no third-party account)

`.github/workflows/cron-sync.yml` is already in the repo. To enable it:

1. Repo → **Settings → Secrets and variables → Actions → New repository secret**:
   - `SYNC_URL` = `https://cottage-woodside-sync.fly.dev` (no trailing slash)
   - `CRON_SECRET` = the same value you set with `fly secrets set`
2. Repo → **Actions** → enable workflows if prompted → open **cron-sync** →
   **Run workflow** once to confirm it works.

Caveats: GitHub cron is best-effort (runs can lag 5–20+ min) and GitHub
**disables scheduled workflows after 60 days with no commits to the repo** —
push anything, or hit **Run workflow**, to re-arm it.

### Option B — cron-job.org (tighter timing)

1. Create a free account at <https://cron-job.org>.
2. **Create cronjob**:
   - URL: `https://cottage-woodside-sync.fly.dev/api/cron/sync`
   - Request method: **POST**
   - Schedule: every 15 minutes
   - **Headers**: `Authorization: Bearer <CRON_SECRET>`
   - Save & enable.
3. Under the job's settings, treat HTTP 200 **and** 409 as success if it lets
   you, and turn off failure email for 409.

Caveat: cron-job.org's free tier aborts the request after ~30 s. A sync pass
over ~12 feeds is normally well under that, but if it does time out the pass
**still finishes server-side** — the timeout is only cosmetic in the job log.

---

## Day-to-day

| Task | Command |
|---|---|
| Ship a new version | `git pull && fly deploy` (migrations run automatically) |
| Tail logs | `fly logs --app cottage-woodside-sync` |
| Shell in | `fly ssh console --app cottage-woodside-sync` |
| Force a resync (due feeds) | `curl -fsS -m 300 -X POST -H "Authorization: Bearer <CRON_SECRET>" https://<app>.fly.dev/api/cron/sync` — or the dashboard's **Sync all now** |
| Scale web memory | `fly scale memory 1024 --process-group web` |
| Wake the machine now | `curl -fsS https://<app>.fly.dev/healthz` |
| Keep it awake (debugging) | set `auto_stop_machines = "off"` + `min_machines_running = 1` in `fly.toml`, `fly deploy`; revert when done |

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

Rough, at current Fly.io pay-as-you-go rates (check
<https://fly.io/docs/about/pricing/> — there is no standing free tier once a
card is on file):

| Item | Notes | ~USD/mo |
|---|---|---|
| **web** `shared-cpu-1x` 512 MB | auto-stopped; runs only for the cron ping (~72×/day) + dashboard use — on the order of 30–60 machine-hours/mo | **$0.20–0.50** |
| **Postgres** `shared-cpu-1x` 256 MB | runs 24/7, cannot auto-stop | **$2–3** |
| Postgres volume + snapshots | 3 GB @ ~$0.15/GB/mo + snapshot storage | **$0.50–0.75** |
| Shared IPv4 + IPv6 | free for an HTTPS-only app behind the proxy | $0 |
| Bandwidth | iCal payloads are a few KB | ~$0 |
| **Total** | | **~$3–5/mo** |

Essentially the whole bill is Postgres. Dropping the always-on `worker`
machine saves ~$2/mo; auto-stopping `web` saves ~$3/mo versus running it 24/7.
The external scheduler (GitHub Actions or cron-job.org free tier) is $0.

To go lower you would have to move Postgres off Fly (e.g. a free-tier Neon /
Supabase instance) — that is the only remaining always-on cost.
