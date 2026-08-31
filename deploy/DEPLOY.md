# Deploying Cottage Woodside Sync

A single Linux host with Docker Engine + Compose v2. Everything runs in
`deploy/compose.prod.yml`: **postgres** (private) · **migrate** (one-shot,
`prisma migrate deploy`) · **web** (`next start`) · **worker** (the sync loop) ·
**caddy** (TLS + reverse proxy).

All commands below run **from the `deploy/` directory**. A shorthand:

```bash
alias dc='docker compose -f compose.prod.yml'
```

---

## 1. First deploy

```bash
git clone <repo> /srv/woodside && cd /srv/woodside/deploy
cp .env.prod.example .env.prod
$EDITOR .env.prod   # set POSTGRES_PASSWORD (in two places), DATABASE_URL, APP_URL, SITE_ADDRESS
```

**DNS:** for automatic HTTPS, point an `A` record for `SITE_ADDRESS` at the host
*before* the first `up`. No domain yet? Set `SITE_ADDRESS=:80` and skip TLS for now.

### 2. Generate secrets

No Node needed on the host — run the project's scripts inside the image:

```bash
dc run --rm --no-deps web npm run gen-secrets
# paste AUTH_SECRET, ENCRYPTION_KEY, CRON_SECRET into .env.prod

dc run --rm --no-deps web npm run hash-password -- 'your-admin-password'
# keep this hash handy for step 4 (it is NOT stored in .env.prod)
```

> **`ENCRYPTION_KEY` is permanent.** It decrypts every stored feed URL. If you
> lose or change it, re-enter all 12 iCal URLs in Settings. Keep it in a password
> manager. `AUTH_SECRET` and `CRON_SECRET` can be rotated freely (rotating
> `AUTH_SECRET` just signs everyone out).

### 3. Bring it up

```bash
dc up -d --build
```

`migrate` applies migrations and exits; `web` and `worker` start once it
succeeds. Check:

```bash
dc ps
dc logs -f migrate        # should end "All migrations have been successfully applied"
curl -fsS https://$SITE_ADDRESS/healthz     # -> ok
```

### 4. Seed the admin account (once)

```bash
dc run --rm \
  -e ADMIN_EMAIL='you@example.com' \
  -e ADMIN_PASSWORD_HASH='<paste the hash from step 2>' \
  web npm run db:seed
```

Idempotent. It creates the admin user, plus the fixed 5-room / 12-listing
skeleton with **placeholder** iCal URLs. (The hash is passed inline rather than
stored in `.env.prod` because it contains `$`.)

### 5. Wire up the calendars

1. Sign in at `https://$SITE_ADDRESS`.
2. **Settings → Listings:** for each of the 12 listings, paste its real Airbnb /
   Booking.com **export** iCal URL into the "replace" box → *Replace*. Adjust the
   room mapping if your topology differs from the seed.
3. For each listing, copy its **outbound feed URL** and paste it into the matching
   platform's calendar **import** slot (Airbnb: connect a calendar; Booking.com:
   Rates & Availability → Sync calendars).
4. **Overview → Sync all now**, then confirm each feed shows "last ok" a moment ago.

### 6. Backups + monitoring — see below.

---

## Upgrades

```bash
cd /srv/woodside && git pull && cd deploy
dc up -d --build      # migrate re-runs automatically; web/worker restart
```

Prisma migrations are **forward-only** (no down-migrations). To roll back a
release that shipped a schema change, restore the pre-upgrade backup (RUNBOOK →
*Restore from backup*) after checking out the previous tag.

---

## The worker, or host cron — pick one

**Default: the `worker` service.** An always-on process that wakes every
`WORKER_TICK_SECONDS` and syncs every feed whose `nextFetchAt` is due. Nothing
else to configure.

**Alternative: host cron.** If you'd rather not run a long-lived Node process
(or you're on a platform that bills idle containers), remove the worker and poke
the cron endpoint instead:

```bash
dc stop worker && dc rm -f worker      # or delete the service from the compose file

# crontab -e  (as the deploy user)
*/3 * * * * curl -fsS -m 300 -X POST -H "Authorization: Bearer <CRON_SECRET>" https://SITE/api/cron/sync >/dev/null
```

`POST /api/cron/sync` runs the **same** pass the worker does and honours each
feed's backoff, so the two are functionally equivalent. Either way the `SyncLock`
row guarantees only one pass runs at a time.

---

## Backups

`deploy/backup/backup.sh` writes a compressed `pg_dump` to `deploy/backups/` and
keeps the newest `BACKUP_KEEP` (14). Add to the deploy user's crontab:

```
17 3 * * *  cd /srv/woodside && bash deploy/backup/backup.sh   >> deploy/backups/backup.log 2>&1
23 4 * * 0  cd /srv/woodside && bash deploy/backup/restore-check.sh >> deploy/backups/restore-check.log 2>&1
```

`restore-check.sh` restores the newest dump into a throwaway database, runs a
sanity query, and drops it — **non-destructive** proof the backup works. Run it
by hand after the first backup:

```bash
bash deploy/backup/restore-check.sh      # expect "PASS"
```

Set `BACKUP_REMOTE` (an `rclone` `remote:path`) in `.env.prod` to also copy each
dump off the box.

## Uptime check

`deploy/monitoring/uptime-check.sh` hits `/healthz` and, if `ICAL_CHECK_URL` is
set in `.env.prod`, fetches one real outbound feed and greps for
`BEGIN:VCALENDAR`. Exit 0 = healthy. Point an external monitor (UptimeRobot,
Healthchecks.io, …) at `https://SITE/healthz`, and/or cron the script:

```
*/5 * * * * cd /srv/woodside && bash deploy/monitoring/uptime-check.sh || <your alert command>
```

---

Operational procedures — rotating a token, replacing a feed URL, handling a
conflict, forcing a resync, restoring — are in **[RUNBOOK.md](./RUNBOOK.md)**.
