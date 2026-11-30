# Railway Deployment

This workspace deploys the domain reputation service to Railway.

## Domain reputation

Use `apps/domain-reputation/Dockerfile` and its `railway.toml`; the Docker build
copies the workspace files and installs only `@walletchan/domain-reputation`.
Attach one volume at `/data`, set `DOMAIN_REPUTATION_SERVICE_TOKEN`, and put
the domain and same token in the website's `DOMAIN_REPUTATION_SERVICE_URL` /
`DOMAIN_REPUTATION_SERVICE_TOKEN` variables. `/readyz` is the deployment
healthcheck. The service loads its last-known-good snapshot from the volume
and polls the fixed MetaMask raw configuration URL with ETag validation.

The additive public `/v1/snapshots/phishing` and `/v1/snapshots/directory`
downloads are served by the same process/domain. Directory sync runs every
12 hours and uses separate files on the same volume. No new environment
variables or volume migrations are required; legacy authenticated lookups and
readiness are unchanged. Directory failures do not block them. See
`apps/domain-reputation/README.md` for response schemas and rollout checks.

Production variables are injected by Railway; do not copy `.env` files into
builds.
