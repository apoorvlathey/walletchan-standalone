# Domain reputation service

## Compatibility and rollout

The existing authenticated `POST /v1/domain/check` contract is unchanged, as is
the website's `/api/domain-reputation` proxy. Released extensions continue using
that path. `/readyz` still depends only on the phishing detector; directory
startup and upstream failures cannot block legacy readiness or lookups.

This backend adds public snapshot downloads for a future extension migration.
It does **not** change extension behavior or remove existing hostname lookups.
No new secrets, environment variables, volume migrations, or extension release
are needed to deploy the backend. Keep the existing service token configured.

## Snapshot API

These routes live at the reputation service's public base URL, not the website
proxy. They need no bearer token and permit cross-origin GET/HEAD requests:

| Endpoint                      | Payload                          | Recommended client interval |
| ----------------------------- | -------------------------------- | --------------------------- |
| `GET /v1/snapshots/phishing`  | `config` and `customAllowlist`   | 5 minutes                   |
| `GET /v1/snapshots/directory` | `protocols` and `curatedDomains` | 12 hours                    |

Each JSON response includes:

- `schemaVersion: 1` and `dataset` (`phishing` or `directory`).
- `revision`: SHA-256 of the dataset fields, excluding freshness metadata.
- `fetchedAt`: last successful upstream fetch/revalidation, in ISO UTC.
- `refreshAfterSeconds`: recommended client polling interval.
- `sources`: upstream source URLs for attribution.

`revision` is a content identifier, not a signature or an ordered checkpoint.
The phishing configuration's `version` is a format version, not a revision.

Both routes support `Accept-Encoding: gzip`, weak `ETag` / `If-None-Match`
validators, bodyless `304` responses, and CORS preflight for `If-None-Match`.
ETags cover the entire response, including freshness: a successful upstream
revalidation changes the ETag even if the dataset revision is unchanged.
The five-minute HTTP cache lifetime is independent of client polling intervals.
Do not cache unavailable (`503`) responses; they use `Cache-Control: no-store`.
Query parameters are rejected. Requests do not trigger upstream refreshes.

Snapshots retain their original `fetchedAt` during failures; serving or caching
them never renews freshness. Clients must assess age themselves, preserve known
threat warnings from stale data, and avoid treating a stale negative result as
proof of safety. Missing data must never cause a per-hostname network fallback.

## Directory sync and interpretation

The backend fetches two fixed sources every 12 hours:

- https://api.llama.fi/protocols
- https://raw.githubusercontent.com/DefiLlama/url-directory/master/domains.json

Protocol records marked `deadFrom` or `deadUrl` are excluded. Valid records are
normalized to `{ hostname, name, url }`, deduplicated, and sorted. Missing or
invalid websites are skipped; empty/malformed feeds are rejected. The curated
`whitelist` and `blacklist` remain separate from protocol records so clients can
preserve provenance. Curated domains have no invented protocol names.

Use exact-host recognition (with an explicit `www.` policy if desired), never
automatic trust of every subdomain. Shared platforms in the curated list do not
verify their hosted users, pages, or content. Protocol/curated recognition must
not override phishing or lookalike warnings. Recognition is not a safety proof.
This dataset is not guaranteed to equal the external directory search index.

The directory is saved separately as `directory.current.json` and
`directory.previous.json` on the existing volume. Valid recent data is reused
across restarts; saves use an atomic rename and corrupt current files fall back
to the validated previous file. Both upstream downloads must succeed before
publication. Failures retain the last good snapshot and retry every five minutes.
Concurrent refreshes share one download. Directory work starts independently of
the legacy service, with bounded bytes, deadlines, and redirects disabled.

The phishing dataset retains its existing independent five-minute sync and
existing volume files. Snapshot downloads contain public data only, without
service credentials, upstream ETags, or user identifiers. The host/CDN still
observes downloader IPs; configure infrastructure logging accordingly.

## Local verification

From the workspace root:

```sh
pnpm build:domain-reputation
pnpm test:domain-reputation
```

After deployment, verify legacy authenticated lookup, `/readyz`, both public
downloads, `If-None-Match` revalidation, and directory recovery before migrating
extension clients. Deploying this backend alone does not make existing clients'
connection checks private.
