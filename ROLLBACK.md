# Rollback & pre-deploy checklist

For this project's actual setup: one Fly.io app (`cottage-woodside-sync`, region
`fra`), a single scale-to-zero `web` machine, **manual `fly deploy`**, migrations
run automatically via `fly.toml` → `[deploy].release_command`, and an external
GitHub Actions cron (`.github/workflows/cron-sync.yml`) that `POST`s
`/api/cron/sync` every ~20 minutes.

There is no CI deploy and no staging environment. Deploys and rollbacks are done
by hand from a machine with `flyctl` authenticated to the app.

---

## Pre-deploy checklist

Run from the repo root, on the commit you intend to ship (clean tree, pushed).

1. **Full test suite green.**
   ```bash
   docker compose up -d postgres
   export TDB="postgresql://woodside:woodside@localhost:5432/woodside_test?schema=public"
   DATABASE_URL="$TDB" npx prisma migrate deploy
   TEST_DATABASE_URL="$TDB" \
     AUTH_SECRET="test-auth-secret-test-auth-secret" \
     ENCRYPTION_KEY="AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" \
     CRON_SECRET="test-cron-secret-value" \
     npm run test:coverage        # unit + integration + the src/domain coverage gate
   TEST_DATABASE_URL="$TDB" npm run test:e2e   # Playwright smoke
   npx tsc --noEmit && npx next lint
   ```
   All of the above must pass. Do not ship on a red suite.

2. **Confirm the outbound-sync state is what you expect.**
   Outbound sync is currently **paused** (`PropertyConfig.outboundSyncEnabled = false`)
   and must stay paused unless a change is explicitly about re-enabling it.
   ```bash
   fly ssh console --app cottage-woodside-sync --command \
     "node -e \"require('@prisma/client');const p=new (require('@prisma/client').PrismaClient)();p.propertyConfig.findFirst().then(c=>{console.log('outboundSyncEnabled =', c && c.outboundSyncEnabled);process.exit(0)})\""
   ```
   (or check Settings → Sync in the dashboard). Expect `false`.

3. **Review migrations.** `git diff main -- prisma/migrations` — additive only
   (new tables / new nullable columns / new enum values). No dropped or renamed
   columns/constraints on `Reservation`, `AvailabilityBlock`, `Conflict`,
   `GeneratedFeed`, `FeedFingerprint`, `FeedState`, `SyncLock`. Remember: a later
   `fly deploy --image <old>` does **not** un-apply a migration (see below), so a
   destructive migration is effectively one-way without a DB restore.

4. **Record the current release** so you can get back to it:
   ```bash
   fly releases --app cottage-woodside-sync | head -5
   fly image show --app cottage-woodside-sync        # current running image ref + digest
   ```
   Copy the current version number and image ref somewhere.

5. **Back up the database** before any non-trivial migration (Fly takes daily
   volume snapshots automatically; take an explicit dump too):
   ```bash
   fly ssh console --app woodside-db --command \
     "pg_dump -Fc -U postgres cottage_woodside_sync" > woodside-$(date -u +%Y%m%dT%H%M).dump
   ```

6. **Have `CRON_SECRET` to hand** for the post-deploy check.

---

## Deploy

```bash
fly deploy --app cottage-woodside-sync
```

Builds the image, runs `npx prisma migrate deploy` in a temporary machine, then
rolls the `web` machine. First build is slow (~3–5 min). The machine may be
stopped afterwards; that is normal (scale-to-zero).

### Post-deploy smoke (do every time)

```bash
curl -fsS https://cottage-woodside-sync.fly.dev/healthz            # -> ok (also wakes the machine)
fly logs --app cottage-woodside-sync                                # watch it boot cleanly, no crash loop
```
Then:
- Sign in to the dashboard; Overview loads without error.
- `curl -s https://cottage-woodside-sync.fly.dev/ical/booking/<a-real-token>.ics`
  → while paused, this must be the empty calendar
  (`PRODID:-//woodside-sync//outbound-paused//EN`, no `BEGIN:VEVENT`,
  header `X-Outbound-Sync: paused`).
- Trigger one sync and confirm it runs:
  ```bash
  curl -sS -m 300 -X POST -H "Authorization: Bearer $CRON_SECRET" \
    https://cottage-woodside-sync.fly.dev/api/cron/sync
  # expect HTTP 200 (pass ran / nothing due) or 409 (a pass already holds the lock)
  ```
  Check Sync Log in the dashboard for a fresh `SyncRun`.

---

## Rollback

### 1. Decide what actually broke

| Symptom | Action |
|---|---|
| App won't boot / crash loop / bad response, **no migration in this deploy** | Redeploy the previous image (§2). Fast, safe. |
| Bad behaviour but app is up, **no migration** | Redeploy the previous image (§2), then investigate. |
| This deploy included a **migration** | Redeploy previous image (§2) **and** assess the schema (§3). |
| Data is wrong / corrupted | Restore the database (§4). Heaviest; last resort. |

### 2. Roll back the code (redeploy a previous image)

```bash
fly releases --app cottage-woodside-sync            # find the last-good version, note its image
fly releases --image --app cottage-woodside-sync    # same list with full image refs
```

Redeploy that image without rebuilding:

```bash
fly deploy --app cottage-woodside-sync \
  --image registry.fly.io/cottage-woodside-sync@sha256:<digest-of-last-good>
```

(You can also use the tag form `registry.fly.io/cottage-woodside-sync:deployment-<id>`
shown by `fly releases --image`.) Newer `flyctl` also has
`fly apps rollback --app cottage-woodside-sync` which redeploys the immediately
previous release — use it only if you have confirmed the previous release is the
one you want.

**Caveats:**
- `fly deploy --image` **still runs `release_command` (`prisma migrate deploy`)**.
  On a rollback that is normally a no-op (no *new* pending migrations). It does
  **not** revert migrations that the bad deploy already applied — the old image
  runs against the newer schema. For this repo's additive-only migration
  convention that is generally fine (extra columns/tables are ignored by the old
  Prisma client). If the bad deploy's migration dropped or renamed something the
  old code needs, code rollback alone is not enough — go to §4.
- The machine may be **stopped** after the deploy. Force it up and re-check:
  ```bash
  curl -fsS https://cottage-woodside-sync.fly.dev/healthz
  fly status --app cottage-woodside-sync
  ```
- Re-run the **post-deploy smoke** above against the rolled-back version.

### 3. If the bad deploy applied a migration

- Rolling the image back does not undo the migration. If the new columns/tables
  are additive and unused by the old code, leave them — they are harmless.
- If the migration is destructive or the old code breaks against the new schema,
  restore the database (§4) to a point before `fly deploy` ran, then redeploy the
  previous image.
- Do **not** hand-write a "down" migration under pressure. Prefer a clean DB
  restore + image rollback.

### 4. Restore the database (data corruption or an irreversible migration)

```bash
# Option A: from the explicit pre-deploy dump
fly ssh console --app woodside-db < woodside-<timestamp>.dump   # then pg_restore inside, or:
cat woodside-<timestamp>.dump | fly ssh console --app woodside-db --command \
  "pg_restore -c -U postgres -d cottage_woodside_sync"

# Option B: from a Fly volume snapshot
fly volumes list --app woodside-db
fly volumes snapshots list <volume-id>
# create a new volume from the chosen snapshot and swap it in per Fly's docs,
# or fork the DB app from the snapshot and repoint DATABASE_URL.
```

`ENCRYPTION_KEY` is permanent and unrelated to a restore — do **not** rotate it;
every stored iCal import URL is sealed with it.

### 5. Sync scheduler during a rollback

The GitHub Actions cron keeps firing `POST /api/cron/sync` every ~20 min and will
wake the machine. That is safe — it treats HTTP 200 and 409 as success and a
connection error as "retry next tick". If you want syncs frozen during an
incident window:

- GitHub → repo → **Actions** → **cron-sync** → **⋯** → **Disable workflow**.
- Re-enable it when the rollback is verified. (GitHub also auto-disables a
  scheduled workflow after 60 days with no commits — a normal deploy re-arms it.)

Manual sync from the dashboard ("Sync all now") and `POST /api/cron/sync` still
work whenever the machine is up.

---

## Quick reference

| Task | Command |
|---|---|
| List releases | `fly releases --app cottage-woodside-sync` |
| Current image | `fly image show --app cottage-woodside-sync` |
| Roll back code | `fly deploy --app cottage-woodside-sync --image <last-good-ref>` |
| One-step previous release | `fly apps rollback --app cottage-woodside-sync` |
| Wake / check machine | `curl -fsS https://cottage-woodside-sync.fly.dev/healthz` |
| Tail logs | `fly logs --app cottage-woodside-sync` |
| Shell in | `fly ssh console --app cottage-woodside-sync` |
| Check outbound-paused state | Settings → Sync, or the `fly ssh` snippet in the checklist |
| Trigger a sync | `curl -sS -m 300 -X POST -H "Authorization: Bearer $CRON_SECRET" https://cottage-woodside-sync.fly.dev/api/cron/sync` |
| Freeze scheduled syncs | GitHub → Actions → cron-sync → Disable workflow |
| DB dump | `fly ssh console --app woodside-db --command "pg_dump -Fc -U postgres cottage_woodside_sync" > woodside-<ts>.dump` |
