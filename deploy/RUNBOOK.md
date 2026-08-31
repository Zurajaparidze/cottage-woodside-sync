# Runbook — Cottage Woodside Sync

Shorthand used below (run from `deploy/`):

```bash
alias dc='docker compose -f compose.prod.yml'
```

---

## Rotate an outbound feed token

**When:** a feed URL leaked, or as routine hygiene. Outbound `/ical/...` URLs are
unauthenticated capability URLs — the token *is* the credential.

1. Settings → the listing → **Rotate token**.
2. Copy the new `/ical/<platform>/<token>.ics` URL.
3. In the platform's extranet, replace the imported calendar URL with the new one
   (Airbnb: remove and re-add the connected calendar; Booking.com: Rates &
   Availability → Sync calendars → edit the URL).

The old URL returns `404` immediately.

---

## Replace a source (import) feed URL

**When:** the platform reissued the export URL, or you mapped the wrong one.

1. Settings → the listing → paste the new URL into the **replace** box → *Replace*.
   It is SSRF-checked, re-encrypted, and `FeedState` is reset so the next sync is a
   full fetch (no conditional headers).
2. Click **Sync now** on that listing.
3. Confirm "last ok" updates and "in feed" shows a plausible event count.

---

## Respond to a conflict (double-booking) alert

The Conflicts screen shows both reservations, their source listings, and the
overlap window. While a conflict is `OPEN`, those dates stay blocked on **every**
feed (the `conflictWidensBlocks` fail-safe), so no third booking can land.

1. Decide which reservation stays.
2. Cancel the other one **on its own platform** (Airbnb or Booking.com extranet).
   The system never cancels a guest booking for you.
3. Back in the app: **Acknowledge** (optional, marks "seen"), then **Mark
   resolved**. Resolving re-runs canonical availability, which releases the
   widened block for any dates no longer double-booked, and regenerates the
   affected outbound feeds.
4. If the cancelled booking is still showing after the next sync, hit **Sync now**
   on that listing so its disappearance is picked up.

---

## Force a resync

| Scope | How |
|---|---|
| One feed | Overview or Settings → **Sync now** on the listing |
| Every feed, now | Overview → **Sync all now** |
| Due feeds only, from a shell | `curl -fsS -m 300 -X POST -H "Authorization: Bearer $CRON_SECRET" "$APP_URL/api/cron/sync"` |

A pass is skipped (HTTP 409, `"another pass holds the sync lock"`) if one is
already running — wait and retry.

---

## Worker isn't syncing

```bash
dc logs --tail=100 worker
dc exec postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c 'SELECT * FROM "SyncLock";'
```

- A crashed pass leaves `SyncLock.holder` set; it **auto-clears after 10 minutes**.
  To clear it now: `... -c 'UPDATE "SyncLock" SET holder=NULL, "acquiredAt"=NULL WHERE id=1;'`
- Restart: `dc restart worker`
- Every feed erroring with the same message → check the source URLs are still
  valid (Settings → *View raw source feed*).

---

## Restore from backup (destructive — production data)

```bash
cd deploy
DUMP=backups/woodside-YYYYMMDDTHHMMSSZ.dump          # pick one

dc stop web worker                                   # quiesce writers
dc exec -T postgres psql -U "$POSTGRES_USER" -d postgres \
  -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='$POSTGRES_DB' AND pid<>pg_backend_pid();" \
  -c "DROP DATABASE \"$POSTGRES_DB\";" -c "CREATE DATABASE \"$POSTGRES_DB\";"
dc exec -T postgres pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges < "$DUMP"
dc up -d web worker
curl -fsS "https://$SITE_ADDRESS/healthz"
```

Then **Sync all now** to reconcile against whatever changed on the platforms
since the dump.

---

## Rotate a secret

- **`AUTH_SECRET`** — new value in `.env.prod`, `dc up -d web worker`. Everyone is
  signed out; no data impact.
- **`CRON_SECRET`** — new value in `.env.prod`, `dc up -d web worker`, update any
  host cron / external caller.
- **`ENCRYPTION_KEY`** — do **not** rotate casually. It decrypts stored feed URLs.
  If you must: change it, `dc up -d`, then re-enter all 12 import URLs in Settings
  (the old ciphertext is now unreadable and each listing will error until
  replaced).

---

## Add a second admin

There's no signup. Insert directly:

```bash
HASH=$(dc run --rm --no-deps web npm run hash-password -- 'their-password' | tail -1)
dc exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c \
  "INSERT INTO \"AppUser\" (id,email,\"passwordHash\",\"createdAt\",\"updatedAt\")
   VALUES (gen_random_uuid(),'them@example.com','$HASH',now(),now());"
```

Deactivate one: `UPDATE "AppUser" SET "isActive"=false WHERE email='...';`

---

## Logs

```bash
dc logs -f web worker            # structured JSON lines to stdout
```

In-app: **Sync log** shows every fetch, parse, reservation change, canonical
update, conflict and feed rebuild, filterable by level and run. Notifications
(sync failures, unreachable feeds, conflicts, truncated feeds, pool
reallocations) surface in the header count and are listed via `GET
/api/notifications`.
