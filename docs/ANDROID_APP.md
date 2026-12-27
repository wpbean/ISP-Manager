# ISP Manager Android app — guide for Claude

Copy this file to the root of the Expo project as `CLAUDE.md`. It describes the existing API and the rules the
app must follow. The backend lives in a separate repo, `../isp-manager`. Do not change it from this project: if
the API lacks something, say so.

## What we are building

An Android app for the staff of a fiber (GPON) internet provider in Bangladesh, used **outdoors, one-handed, on
weak mobile internet**. The web app already covers the office; this app must make field work faster.

**Version 1:** login, customers, network map. **Offline:** the last synced data stays viewable; saving needs
internet. **Users:** all staff roles.

**Not in version 1:** payments, expenses ledger, photos, offline editing, user management, CSV import/export,
the schematic canvas (React Flow, web only). Don't build these unless asked.

## Setup

- Expo + TypeScript (strict) + expo-router. Android only. Use a development build (`expo run:android`), not Expo Go,
  because the map library has native code. Install Expo libraries with `npx expo install` and check their current docs.
- Suggested libraries: TanStack Query, react-hook-form + `@hookform/resolvers`, `zod` ^4.6.7, `expo-secure-store` (token),
  `expo-sqlite` or `expo-file-system` (snapshot; it is too big for SecureStore, and AsyncStorage has size limits on Android),
  `expo-location`, `expo-crypto` (`randomUUID`), `expo-device`, `@react-native-community/netinfo`.
- Map: `@maplibre/react-native` needs no Google API key. `react-native-maps` needs a Google Maps key on Android.
  Take tiles from a provider whose terms allow app use, with attribution. Do not bulk-download tiles from
  `tile.openstreetmap.org`; its policy forbids it. Pins and cables must still draw when tiles cannot load.

### Shared code (types, validation, permissions, fiber helpers)

Copy it, never retype it:

```jsonc
// package.json scripts
"sync:shared": "rm -rf src/shared && cp -R ../isp-manager/shared/src src/shared"
// tsconfig.json compilerOptions.paths
"@isp/shared": ["./src/shared"]
```

Commit the copy, never edit it here, and re-run the script after backend changes. It gives you:

| File | Use |
|---|---|
| `types.ts` | Response types: `Customer`, `FiberNode`, `FiberLink`, `FiberNetwork`, `SyncSnapshot`, `DeviceSession`… |
| `schemas.ts` | zod input schemas. Use them as form resolvers; the server validates with the same ones |
| `constants.ts` | `can(role, permission)`, `NETWORK_FIELDS`, labels, `FIBER_HEX`, `fiberColorFor`, `ponLabel`, `splitterOutputs` |
| `fiber.ts` | `indexNetwork`, `nodePos`, `traceUpstream`, `distanceM`, `freeOutPorts`, `freeInSlots`, `freeSpliceIns`, `defaultSplice`, `nextName`, `cableCores`, `nextFreeCore`, `insertBend`, `portName`, `spliceInLabel`… |
| `coords.ts` | `parseLatLng` (pasted coordinates or a Google Maps link) |

### Environments

- Production: `https://manager.quadlinkbd.com/api/v1`. **This is live customer data: never test writes against it.**
- Local: run the backend with `npm run dev` in `../isp-manager` (port 4000, or `PORT` in `server/.env` if that is taken),
  then `adb reverse tcp:4000 tcp:4000` and use `http://localhost:4000/api/v1`. Android release builds block plain HTTP.
- Base URL in `EXPO_PUBLIC_API_URL`. Health check: `GET /api/health` (outside `/api/v1`).
- Demo logins on a seeded local database: `admin@isp.local / admin12345`; `manager@`, `tech@`,
  `billing@isp.local / staff12345`. Never ship these.

## API basics

- JSON in and out. `Authorization: Bearer <token>`. Single records come as `{ data: … }`, lists as
  `{ data: [], meta: { page, pageSize, total, totalPages } }`. Deletes and assignments answer `204` with no body.
- Dates without time are `"YYYY-MM-DD"` strings. Never pass them through `new Date()` for display (timezone shift).
  "Today" is the day in `Asia/Dhaka`, not the phone's timezone. Timestamps are ISO strings. Money is a number in BDT (৳).
- Send `""` or `null` to clear an optional field. Leave a key out to keep its value.
- Errors: `{ error: { message, code, details? } }`. `message` is ready to show to the user. For `VALIDATION_ERROR`,
  `details` maps field → messages; put them on the form fields.
- A proxy sits in front of the API, so a 502/52x answer can be HTML. Never assume an error body is JSON.

| Status / code | What the app does |
|---|---|
| 400 `VALIDATION_ERROR`, `BAD_REQUEST` | Show on the form |
| 401 `INVALID_CREDENTIALS` | Wrong email or password (login screen only) |
| 401 `SESSION_REVOKED`, `ACCOUNT_DISABLED`, `INVALID_TOKEN`, `UNAUTHENTICATED` | Delete the token **and the offline snapshot**, go to login |
| 403 `FORBIDDEN` (login: `ACCOUNT_DISABLED`) | Show the message; refresh `/auth/me`, the role may have changed |
| 404 `NOT_FOUND` | It was deleted elsewhere: sync and close the screen. On a repeated DELETE, treat as success |
| 409 `DUPLICATE` | Port, core, name, RADIUS ID… already in use: show the message, sync, keep the form open |
| 409 `REQUEST_IN_PROGRESS` | See "Safe retries" |
| 429 `RATE_LIMITED` | Too many logins (20 per 15 minutes per IP address) |
| No answer / timeout | Keep the form and its data, offer Retry |

### Login and sessions

```
POST /auth/login   { email, password, device: { name: "Samsung A54", platform: "android", appVersion: "1.0.0" } }
→ { token, user }
```

- **Always send `device`.** The token then stays valid until the phone has been unused for 60 days, and it can be logged
  out remotely (web: Settings → Signed-in phones; an admin resetting the password also does it). Without `device` you get
  the web token, which stops after 7 days. There is no refresh token.
- Keep the token in SecureStore only. Never log it.
- On start: show the cached snapshot at once, then `GET /auth/me` → `{ user }`. Being offline is **not** a reason to log out;
  only a 401 is. Cache the user too, so permissions work offline.
- `POST /auth/logout` → 204, then delete the token, snapshot and cached user. If offline, delete them anyway.
- `GET /auth/sessions` → `{ data: DeviceSession[] }`, `DELETE /auth/sessions/:id`, `POST /auth/change-password`
  `{ currentPassword, newPassword }` (logs out the user's other phones).

### Offline snapshot

`GET /sync` → `{ data: { customers, network } }`: every customer (without `nid`) plus the whole fiber network
(`network` is `null` for roles without `network:read`).

- Save the response and its `ETag`. Next time send `If-None-Match: <etag>`; `304` with no body means nothing changed.
  `fetch` reports 304 as `ok: false`, and axios rejects it by default: handle it explicitly. Do not send
  `Cache-Control: no-cache`; it switches 304 off.
- Sync on app start, on coming to the foreground, when internet returns, on pull-to-refresh, and **after every write**.
  Nothing pushes changes to the phone.
- Replace the whole snapshot in one step (write, then swap), so an interrupted save cannot corrupt it.
- List, search, filters, map and "nearby" all run on the snapshot, so they are instant and work offline.
  Search name, phone, altPhone, customerCode, radiusId, pppoeUsername, onuSerial and address.
- Always show when data was last synced, with a clear offline banner. Offline: disable Save, never pretend it saved.
- The snapshot holds personal data: keep it in app-private storage, exclude it from Android backup
  (`android.allowBackup: false`), and tie it to the logged-in user.

### Safe retries

On a bad connection a request can succeed although the answer never arrives.

- **Every POST except login/logout sends `Idempotency-Key: <uuid>`.** Create the key when the form opens and use the **same key**
  for each retry of that form. The server repeats its first answer (header `Idempotency-Replayed: true`) instead of creating
  a second record. Keys are remembered for 24 hours.
- After a 4xx or 5xx the key is free again: fix the form and resend with the same key.
- 422 `IDEMPOTENCY_KEY_REUSED`: a request with this key succeeded but the content is now different. The first save **did** work:
  sync, show the saved record, and use a new key for anything new.
- 409 `REQUEST_IN_PROGRESS`: wait 2 seconds and retry with the same key, a few times. If it stays, sync and check whether
  the record exists before trying with a new key.
- PATCH and DELETE need no key; repeating them is harmless.
- Use a timeout of about 20 seconds. Never auto-retry a POST without its key.

## Permissions

Use `can(user.role, permission)` to hide what a user may not do; the server enforces it anyway.

| | ADMIN, MANAGER | TECHNICIAN | BILLING |
|---|---|---|---|
| See customers | yes | yes | yes |
| Add customers, change status | yes | no | no |
| Edit customers | all fields | only `NETWORK_FIELDS` (GPS, ONU, PPPoE, signal, fiber) | no |
| Delete customers | yes | no | no |
| See and edit the network, connect customers to ports | yes | yes | no (hide the Map tab) |

A technician's PATCH containing **any** other field is rejected as a whole: send only changed fields.

## Customers

| Call | Notes |
|---|---|
| `GET /customers/:id` | Full record including `nid`. Load it before editing |
| `GET /customers?q&status&expiry&area&ponId&page&pageSize&sort&order` | Paged; normally the snapshot is enough. Each row also has `onu` `{status, present, rxPower}` \| `null` — live state of the linked ONU (not in the snapshot) |
| `GET /customers/areas` → `string[]` | Area suggestions |
| `POST /customers` | `customerSchema`. Required: name, phone, address, packageSpeed, monthlyFee |
| `POST /customers/quick` `{ status, customers: [{ name, phone, radiusId?, pppoeUsername?, onuSerial?, ponId?, onuId? }] }` | → `{ created: [{ index, id, customerCode, name }], failed: [{ index, field?, message }] }`. **Failures come with a 2xx status**: check `failed` |
| `PATCH /customers/:id` | `customerUpdateSchema`; only changed fields |
| `PATCH /customers/:id/status` `{ status }` | `PENDING`, `ACTIVE`, `SUSPENDED`, `DISCONNECTED` |
| `DELETE /customers/:id` | Also deletes the customer's payments forever. Leave it out of version 1 |

Rules:

- **Editing:** load the fresh record, let the user edit, then PATCH only what they changed. Otherwise old data from the phone
  overwrites newer changes made in the office.
- One date in the UI, "Expire date": whenever you send `expireDate`, send `billingDate` with the same value. `connectionDate`
  is labelled "Join date". New customer defaults: status Active, 25 Mbps, ৳500, join date today, expire date join + 30 days.
- "Expired" is not a status: it means `expireDate < today`. "Expiring" means within 7 days (`EXPIRING_SOON_DAYS`).
- `radiusId`, `pppoeUsername` and `onuSerial` are unique across customers.
- Quick-added customers have an empty `address` and `packageSpeed`. Show them as "incomplete" and allow finishing them.
- **Connected to a splitter** (`fiberNodeId` set): `oltName`, `ponPort`, `splitterName`, `splitterRatio`, `splitterPort`,
  `boxName` and `coreColor` belong to the network map. Show them read-only and change them through `/network/assignments`;
  a PATCH on them skips the port checks or gets overwritten.

## Network

### Model

`OLT → PON port → cable → TJ box (splices) → splitter → customer`. The graph is `{ nodes, links, customers }`; run
`indexNetwork(network)` once per snapshot and use the index everywhere.

- **Node** (`OLT`, `TJ_BOX`, `SPLITTER`), name unique per type. OLT: `ponPorts`, `ponPrefix` (port 4 → `0/1/4`).
  TJ box: `cablePorts` = number of **splice rows** (default 4); the UI shows twice that as "ports", In on the left and Out on
  the right. Splitter: `splitterRatio` `1:N` = N outputs, and `boxId` = the TJ box it sits in.
- **A splitter has no GPS of its own**; the server clears it. Its position is its box's: always use `nodePos(ix, node)`.
- **Link = one fiber core**, not one cable. Links with the same `cableCode` between the same two nodes are one physical cable:
  draw one line and list its cores (`cableCores`). Cores of one cable **can run in opposite directions**: compare `fromNodeId`,
  and use `flipRun` to see marks / `path` from the other end. `coreCount`, `length`, `startMark`, `endMark` and `path` are shared; the
  server copies them to every core (mirrored on cores running the other way).
- `fromPort` is always set. `toPort` is the splice position when the target is a TJ box, otherwise null.
- **Splice:** for a core leaving a TJ box, `spliceIn` is the In position it is joined to (any position, any color);
  `null` = not spliced, so nothing behind it has signal from the OLT.
- `path` is `[[lat, lng], …]`, only the bends between the two ends. **MapLibre uses `[lng, lat]`: convert at the map
  component and nowhere else.** Round coordinates to 6 decimals.
- `startMark`/`endMark` are the meter numbers printed on the cable. If `length` is empty it becomes their difference.

### Calls (writes need `network:manage`)

| Call | Body / notes |
|---|---|
| `GET /network` → `{ data: FiberNetwork }` | Same as `/sync`'s `network` |
| `POST /network/nodes` | `fiberNodeCreateSchema`: `{ type, name, latitude, longitude, address, …, posX, posY }` |
| `PATCH /network/nodes/:id` | Partial; `type` is fixed. Port counts cannot shrink below used ports |
| `DELETE /network/nodes/:id` | **Also deletes every cable attached to it** and disconnects its customers |
| `POST /network/links` | `{ fromNodeId, fromPort, toNodeId, toPort?, spliceIn?, cableCode, coreCount, tubeColor, coreNumber, coreColor, length, startMark, endMark, path, notes }` |
| `PATCH /network/links/:id` | The ends are fixed: to re-route, delete and add again. `spliceIn` and `path` can change |
| `DELETE /network/links/:id` | One core only |
| `POST /network/links/:id/insert-box` | `{ boxId }` or `{ newBox: { name, latitude, longitude, cablePorts, posX, posY } }`, plus `wholeCable` (default true), `mark`, `lengthToBox`. Cuts the cable and splices a TJ box in. → `{ data: { box, links } }` |
| `POST /network/links/:id/feed-splitter` | `{ splitterId }`. For a core drawn **leaving** a TJ box that really brings light back to it: reverses the core through the spliced boxes and feeds a splitter inside that box from it. Check `planTurnCore(ix, link)` first (`{ error }` when impossible). 201 → `{ data: link }` |
| `POST /network/assignments` | `{ customerId, nodeId, port }`: connect to a splitter output. Also moves an already connected customer. 204 |
| `DELETE /network/assignments/:customerId` | Disconnect. 204 |

The server rejects: a second cable on a port, a second core on a splice position, a second input to a splitter, a cable into an
OLT unless it comes from a TJ box Out port (one uplink per OLT), a core number used twice in a cable, and loops. Offer only free
choices (`freeOutPorts`, `freeInSlots`, `freeSpliceIns`, `nextFreeCore`), but still show the server's message: someone may have
taken the port meanwhile.

- One write can change other cores and customers' fiber fields on the server. **Never patch the local graph by hand; sync after
  each write.**
- `posX`/`posY` place the device on the web schematic. For a new device or `newBox` send `posX: 0` and `posY` = the largest
  `posY + 120 + 24 × outputPorts(node)` over all nodes, so it does not cover others. Never change them for existing devices.
- Default names come from `nextName(nodes, type)`.

### OLTs and ONUs (optional, online only)

`GET /olts` → `Olt[]`, `GET /olts/:id/onus` → `Onu[]` (`network:read`): status, signal, distance and linked customer of every ONU, as of
`lastSyncAt`. `Olt.health` (null before the first sync, every value may be null) has CPU, RAM, temperature, optics and interfaces;
`GET /olts/:id/history?hours=24` → `OltHistoryPoint[]` for charts. `POST /olts/:id/sync` (`network:manage`) answers 202 at once; poll `GET /olts/:id` until `syncing` is false, then read
`lastError`. `PUT /olts/:id/onus/:onuId/customer` `{ customerId | null }` links or unlinks:
the customer's ONU serial, model, PON / ONU ID and signal are set from the ONU, and cleared when unlinked. `GET /customers/:id/onu` →
`Onu & { olt: { id, name } } | null` (`network:read`) is the linked ONU of a customer. Not part of `/sync`; linked customers get their
`rxPower` / `txPower`, `ponId` / `onuId` and (when not connected to a splitter) `oltName` / `ponPort` from the OLT, so prefer linking an
ONU to editing these fields.

## Screens (version 1)

Bottom tabs: **Map**, **Customers**, **More**.

1. **Map**: pins for OLTs, TJ boxes and customers with GPS (customer color = status), and cables along `path` in the core color.
   Cluster customers when zoomed out. My location, search, layer toggles. Tapping opens a bottom sheet over the map.
2. **Device sheet**: details, distance from me, Navigate, and:
   - TJ box: its splices (In core → Out core, with colors), its splitters, add splitter, edit splice.
   - Splitter: every output with its color and customer, or "free"; tap a free port to connect a customer (nearest first).
   - Cable: cores, marks, length, edit route, insert a TJ box here.
3. **Add to the network**: "at my location" or by moving the map under a fixed crosshair. Avoid tiny drag targets.
4. **Customers**: instant search; filters for status, expired/expiring, area, PON; sort by "nearest".
5. **Customer**: Call, WhatsApp, Navigate; expiry; ONU and signal; the **path to the OLT** from `traceUpstream(ix, fiberNodeId)`,
   listing each cable, core color and box. If `olt` is null, show where the path breaks.
6. **Customer form**: "Use my location" for GPS, `rxPower` entry, only the fields the role may edit.
7. **More**: account, last sync and Sync now, my phones, change password, theme, app version.

Field details:

- GPS: ask for permission when first used, request high accuracy, **show the accuracy in meters**, and warn above 20 m.
  Setting GPS on something that already has a position needs confirmation showing how far it moves.
- Navigate: open `google.navigation:q=LAT,LNG`, falling back to `geo:LAT,LNG?q=LAT,LNG`. Call: `tel:`. For `wa.me`, turn
  `01XXXXXXXXX` into `8801XXXXXXXXX`.
- Deleting always asks first and names the consequences, e.g. "TJ-07 and its 3 cables will be deleted".

## Design

Same look as the web app; full rules in `../isp-manager/design.md`.

- Dark by default: canvas `#0b0e11`, cards `#1e2329`, raised `#2b3139`, text `#eaecef`, muted `#929aa5`. Light theme (better in
  sunlight): canvas `#f5f5f5`, cards `#ffffff`, text `#181a20`, lines `#eaecef`.
- One accent, yellow `#FCD535`, always with black text on it. Yellow *text* on the light theme is `#8a6400`.
- Status, always with its label: Active `#0ecb81`, Pending `#3b82f6`, Suspended `#FCD535`, Disconnected `#f6465d`.
- Inter for text, IBM Plex Sans with tabular figures for every number. Buttons radius 6, cards 12. No gradients, no heavy shadows.
- Touch targets at least 48 dp, main actions at the bottom within thumb reach.
- Fiber colors come from `FIBER_HEX`, always with the color's name; outline white and black so they show on both themes.

## Working rules

- Put all HTTP in one client module (token, timeout, idempotency key, error parsing, 401 handling) and all server access in
  hooks. No `fetch` in screens.
- Build in this order, each step working on a real phone before the next: login and session → sync and offline cache →
  customers (read) → map (read) → customer editing → connecting customers → adding devices and cables → splices, routes, insert box.
- Run `tsc --noEmit` after every change. Unit-test the sync/304 handling and the idempotency retry logic.
- Before calling a feature done, test it in airplane mode, with internet lost during a save, and as a technician.
