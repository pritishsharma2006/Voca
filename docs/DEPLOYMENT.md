# Voca V1 deployment guide

Voca is a deployment-ready backend portfolio project. This guide runs the verified V1 stack on a local Docker host for development, review, or demonstration. The repository does not provide a publicly hosted production service.

## Architecture

| Service | Responsibility |
| --- | --- |
| `api` | Fastify HTTP API for authentication, audio, posts, social interactions, and moderation. It writes application data to PostgreSQL, uses Redis for infrastructure such as rate limiting, uploads audio to R2, and signs eligible playback URLs. |
| `dispatcher` | Claims pending PostgreSQL outbox rows and publishes deterministic jobs to the BullMQ `storage-deletion` queue. Reconciliation checks for missing or inconsistent queue jobs. |
| `worker` | Consumes BullMQ jobs, claims and renews PostgreSQL processing leases, deletes remote objects, and records the result. |
| `postgres` | PostgreSQL 17 stores application records, the Prisma Next release marker, and the authoritative storage deletion outbox. |
| `redis` | Redis 7 backs BullMQ and rate limiting. Compose uses append-only persistence and `noeviction`. |

[Release Compose](../docker-compose.release.yml) names the project `voca-release`. Its bridge `voca-release_voca-network` lets containers resolve PostgreSQL as `postgres:5432` and Redis as `redis:6379`. The API listens on port 3000 in the container and is published only to `127.0.0.1:3002` on the host. PostgreSQL and Redis have no published host ports. The release project owns `voca-release_postgres_data` and `voca-release_redis_data`. The default development project and regression infrastructure use separate resources.

A successful `DELETE /audio/:id` removes the unattached audio record and inserts its outbox row in one PostgreSQL transaction. HTTP `202 Accepted` confirms the transaction. The dispatcher and worker complete remote deletion asynchronously. A queue delivery can repeat, so job claims and remote deletion are designed to tolerate retries. New audio uses a private Cloudflare R2 bucket. Clients fetch eligible media directly with a time-limited signed URL. See the [System Design Document](Voca-SDD.md) for claim, retry, and reconciliation behavior.

The [Dockerfile](../Dockerfile) compiles TypeScript with the full lockfile dependencies. A separate `production-dependencies` stage performs a clean install with `--omit=dev --omit=peer --omit=optional`. The non-root application runtime contains the compiled entry points, FFmpeg/FFprobe, and production modules, including Prisma Next's PostgreSQL runtime and Argon2. It excludes the Prisma CLI, conventional Prisma Client, and TypeScript compiler. The separate `release-migration` image keeps Prisma CLI, the emitted contract, migration history, and snapshots. The API, dispatcher, and worker share the application image and use different entry points.

## Release setup

### Prerequisites

- Node.js 22.18 or newer for the host initializer.
- Docker Engine or Docker Desktop with the Compose plugin and `up --wait` support.
- Outbound access to Docker Hub, the npm registry, and the selected R2 endpoint.
- An available loopback port 3002 and enough space for images, database volumes, and backups.
- A Cloudflare account with an isolated R2 bucket. The container image provides FFmpeg, so the release workflow runs without a host FFmpeg install.

Clone the repository and run the remaining commands from its root.

```sh
git clone https://github.com/pritishsharma2006/Voca.git
cd Voca
```

### Configure R2 and release secrets

Create a private bucket dedicated to the release demo, such as `voca-release`. Create R2 S3 credentials with **Object Read & Write** permission scoped to that bucket only. Use the bucket's S3 endpoint. Public bucket access is unnecessary for signed playback. Keep development and real user media outside the demo bucket. [Cloudflare R2 authentication](https://developers.cloudflare.com/r2/api/tokens/)

On a new checkout, copy [`.env.release.example`](../.env.release.example) to `.env.release`, for example with `cp .env.release.example .env.release` in a POSIX shell or `Copy-Item .env.release.example .env.release` in PowerShell. If the file already exists, edit it in place and preserve its nonempty secrets. Set these values in the local file.

| Variable | Value |
| --- | --- |
| `POSTGRES_PASSWORD` | Leave blank on a fresh setup for the initializer to generate a 32-byte hexadecimal value. Keep the matching password for an existing PostgreSQL volume. |
| `JWT_SECRET` | Leave blank on a fresh setup for the initializer to generate an independent 32-byte hexadecimal value. Keep it stable across normal restarts. |
| `R2_ACCOUNT_ID`, `R2_BUCKET_NAME` | Cloudflare account ID and the isolated bucket name. |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | Bucket-scoped S3 credentials. |
| `R2_ENDPOINT` | S3 API endpoint, typically `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`. Use Cloudflare's endpoint for the bucket's jurisdiction. |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Leave blank for the R2-only demo. Legacy deletion needs credentials for the account that owns those assets. |

Compose constructs the container-local PostgreSQL and Redis URLs. Leave unrelated host-level Compose and credential overrides unset. Git ignores `.env.release` and the initializer lock, and the Docker build excludes environment files. Keep the file private. Use `config --quiet` when checking Compose, since rendering the resolved configuration can reveal secrets.

### Initialize the database

```sh
node scripts/init-release-db.mjs
```

The initializer fills missing secrets, verifies Compose isolation, starts only release PostgreSQL and Redis, and launches the one-shot migration container on the release bridge. For an empty database it initializes from the recorded pre-index snapshot, previews the path to `v1`, then applies the historical `postListen` absence correction and the feed/follow index migration through Prisma. Success includes strict contract verification, **14 public tables**, **43 indexes**, no `postListen`, the required `voca:post-listen-absent` invariant, and an empty final migration preview.

The initializer refuses to run while the release API, dispatcher, or worker is active. If you intentionally stop those processes and rerun it on a database already at `v1`, it verifies the existing database without reapplying migrations or overwriting data. An unknown marker or unexpected schema stops the procedure. See the [V1 database guide](Voca-V1-database.md) for the migration path and the historical replay limitation.

### Build and start the release services

```sh
docker compose --project-name voca-release --env-file .env.release -f docker-compose.release.yml config --quiet
docker compose --project-name voca-release --env-file .env.release -f docker-compose.release.yml build api
docker compose --project-name voca-release --env-file .env.release -f docker-compose.release.yml up -d --wait --no-deps --no-build api dispatcher worker
docker compose --project-name voca-release --env-file .env.release -f docker-compose.release.yml ps
```

Building `api` builds the shared `voca-app:1.0.0` image. The last startup command assumes the initializer has already left PostgreSQL and Redis healthy. It scopes container changes to the three application services.

```sh
curl -fsS http://127.0.0.1:3002/health
curl -fsS http://127.0.0.1:3002/ready
```

Use `curl.exe` in PowerShell if `curl` is aliased. `/health` returns HTTP 200 with `{"status":"ok"}` when the API is live. `/ready` probes PostgreSQL and Redis, returning 200 when both are reachable and 503 otherwise. It does not probe R2, the dispatcher, or the worker. Compose has independent health checks for the API, PostgreSQL, and Redis. The dispatcher and worker only report their container running state and application logs.

### Connect Postman

Import [the V1 collection](../postman/Voca-V1.postman_collection.json) and [the local environment template](../postman/Voca-Local.postman_environment.json). Duplicate the template into a local release environment and set `baseUrl` to `http://127.0.0.1:3002`. The committed template points to host-run development on port 3000. Use demo-only accounts, leave `allowDeletion=false` by default, and keep credentials and tokens out of exports and recordings. The [Postman guide](../postman/README.md) lists the request order and deletion safeguards.

## Operations

### Logs and service lifecycle

```sh
docker compose --project-name voca-release --env-file .env.release -f docker-compose.release.yml logs --tail 100 api dispatcher worker postgres redis
docker compose --project-name voca-release --env-file .env.release -f docker-compose.release.yml logs --follow api dispatcher worker
```

For a planned stop, stop the API first to prevent fresh requests, then stop the consumers. Stop PostgreSQL and Redis afterward if ending the whole session.

```sh
docker compose --project-name voca-release --env-file .env.release -f docker-compose.release.yml stop api
docker compose --project-name voca-release --env-file .env.release -f docker-compose.release.yml stop dispatcher worker
docker compose --project-name voca-release --env-file .env.release -f docker-compose.release.yml stop postgres redis
```

Compose sends SIGTERM. The API drains requests and closes resources with its 30-second application deadline. The dispatcher stops its polling loop and closes connections. The worker waits for active processing before closing. Compose gives each application service a 60-second stop grace period. Check logs and exit status if a stop exceeds expectations. Avoid force-killing active consumers during routine maintenance.

For an existing initialized stack, start data services, wait for health, then start the application services.

```sh
docker compose --project-name voca-release --env-file .env.release -f docker-compose.release.yml up -d --wait --no-deps --no-recreate postgres redis
docker compose --project-name voca-release --env-file .env.release -f docker-compose.release.yml up -d --wait --no-deps --no-build api dispatcher worker
```

For an application rebuild with the same database contract, build first, then recreate only the application containers. Confirm the API is ready again and check dispatcher and worker logs afterward.

```sh
docker compose --project-name voca-release --env-file .env.release -f docker-compose.release.yml build api
docker compose --project-name voca-release --env-file .env.release -f docker-compose.release.yml up -d --wait --no-deps --no-build --force-recreate api dispatcher worker
```

This keeps both data services and volumes in place. Review the migration plan separately when the contract changes.

### Persistence and backups

`stop` and application-only recreation preserve the named volumes. Redis AOF keeps queue state across ordinary restarts. PostgreSQL remains the durable record of deletion intent, and reconciliation can recover some missing Redis jobs. Volumes alone provide no independent backup.

Capture a PostgreSQL backup before migration or maintenance. Use a unique filename and a private local destination outside the repository. Here the archived dump is written inside the PostgreSQL container first, so copying works without shell-specific binary redirection.

```sh
docker compose --project-name voca-release --env-file .env.release -f docker-compose.release.yml exec -T postgres pg_dump -U voca -d voca --format=custom --file=/tmp/voca-release-backup.dump
docker compose --project-name voca-release --env-file .env.release -f docker-compose.release.yml exec -T postgres pg_restore --list /tmp/voca-release-backup.dump
docker compose --project-name voca-release --env-file .env.release -f docker-compose.release.yml cp postgres:/tmp/voca-release-backup.dump ../voca-release-backup.dump
```

A readable archive listing checks the archive format. Verify recovery by restoring to a separate PostgreSQL instance and checking the restored data before relying on it. The dump excludes Redis state and R2 objects. Plan separate Redis and R2 retention, and keep consumers stopped while inspecting a restored database so stale outbox rows cannot delete live media. Never remove the data volumes as part of an ordinary restart, rebuild, or troubleshooting procedure.

### Inspect storage deletion safely

Read job state from PostgreSQL without exposing storage keys or error payloads.

```sh
docker compose --project-name voca-release --env-file .env.release -f docker-compose.release.yml exec -T postgres psql -X -U voca -d voca -c 'SELECT id, status, attempts FROM public."storageDeletionJob" ORDER BY id DESC LIMIT 20;'
```

Before a demo deletion, verify the release environment, the test resource's ownership, and the bucket scope. Delete the test post first if it still references the audio, then delete that audio. HTTP `202` is expected. Check for `COMPLETED` and verify absence of the exact test object with authenticated R2 access. A playback failure alone could also mean the signed URL expired.

For unexpected `PENDING`, `DISPATCHED`, `PROCESSING`, or `FAILED` states, correlate the job ID with dispatcher and worker logs, and check Redis and provider access. Allow automatic retry and reconciliation to run. Investigate terminal failures before any manual intervention. Do not flush Redis, manually change claim or completion fields, or delete unrelated R2 objects to clear the queue.

### Troubleshooting

| Symptom | What to inspect |
| --- | --- |
| Compose reports missing PostgreSQL password | Run the initializer from the repository root and confirm the ignored file exists. A password changed after PostgreSQL volume initialization will not update the existing database user automatically. |
| The initializer reports a project, marker, or invariant mismatch | Check the project name, network, volume labels, and active application services. Review the database guide before proceeding. Preserve the existing database and migration metadata. |
| Port 3002 is unavailable | Identify the process already using that loopback port before starting the API. Port 3000 is the separate host-run development default. |
| `/health` passes but `/ready` returns 503 | Check release PostgreSQL and Redis health and API logs. Confirm the API is attached to the release bridge. |
| The API or worker fails at startup | Check that all required R2 settings and a JWT secret are present in `.env.release`, then inspect the relevant service logs locally. Apply changed env settings by recreating application containers. |
| Upload, playback, or deletion fails | Check the private bucket name, S3 endpoint, token scope, and any quota or connectivity errors. For uploads also verify the file type and size, and check FFprobe logs. API readiness excludes R2 and background consumers. |

## Verification record

Phase 14.5 and the hardened image verification completed with the following results. These checks apply to the isolated release environment and the tested Linux application image.

| Check | Verified result |
| --- | --- |
| Automated tests | 433 application and integration tests plus 9 storage unit tests. **442 passed, zero failures, zero skips.** |
| Build | TypeScript checking and production compilation passed. The hardened application image and separate release-migration image built successfully. |
| R2 lifecycle | Real upload to the isolated bucket, byte-identical signed playback, and asynchronous deletion verified by an independent R2 `HEAD` returning 404 for the test object. |
| Queue and database | Observed PostgreSQL `PENDING`, dispatcher publication and `DISPATCHED`, BullMQ completion, and PostgreSQL `COMPLETED` with a completion timestamp. |
| Persistence | PostgreSQL record fingerprints, a Redis canary, and the completed BullMQ job survived container restarts with the same volumes. |
| Graceful shutdown | API, dispatcher, and worker logged shutdown and exited with code 0 on SIGTERM. A separate runtime check verified that an in-flight HTTP request finished before resources closed. |
| Image size | Docker reported approximately **2.85 GB → 1.11 GB**, a **61.01%** reduction on Linux/amd64. |
| Runtime npm audit | **Zero reported findings** with the same dependency omission flags used to build the hardened Linux application runtime. |

For local regression commands, see [Testing and Verification](../README.md#testing-and-verification). The integration suite uses `voca_outbox_test` and separate test Redis, independent of the release project.

## Security and limitations

- The tooling-inclusive npm audit reported **21 findings, 17 high and 4 moderate**. This scope includes the full build and migration dependency graph. Keep the migration image short-lived and on the isolated network. Review and update that toolchain separately from the application runtime.
- A clean runtime npm audit covers the installed JavaScript dependency set at the time of the check. It does not cover base-image operating system packages, container configuration, cloud permissions, operational controls, or future advisories.
- Prisma Next still uses release-candidate versions, including CLI `8.0.0-rc.11` and `@prisma/orm-postgres` `8.0.0-rc.8` in the tested lockfile. Verify compatibility and migration behavior before upgrading. Full historical replay from empty has a known R2-era migration limitation, and direct initialization at the latest hash omits the historical release invariant. Use the documented pre-index bootstrap.
- Live legacy Cloudinary deletion remains unverified. R2 is the verified provider for the V1 demo.
- The dispatcher and worker have no independent Docker health checks. Verify their logs and outbox progress. API readiness covers PostgreSQL and Redis only.
- V1 retains the application limitations documented in the [API reference](Voca-API.md#27-known-v1-limitations) and [System Design Document](Voca-SDD.md#26-known-limitations), including disabled account deletion, offset-based feeds, capped follower/following results, and at-least-once deletion. Production-scale throughput, disaster recovery scheduling, and public hosting are outside the verified deployment scope.

## Portfolio demonstration

Allow about **six minutes**. Before recording, verify the release is ready, prepare a disposable audio sample and demo account, and hide credentials, JWTs, and signed URL query strings.

| Time | Demonstration |
| --- | --- |
| 0:00–1:00 | Show `docker compose ps`, the loopback API, the private data network, and the separate application and migration images. Explain PostgreSQL, Redis, and R2 roles. |
| 1:00–2:00 | Show `/health` and `/ready`. Use the release Postman environment to show authenticated identity, search, or a published post. |
| 2:00–3:30 | Upload the test audio, publish a public post, and play it via the signed URL. Demonstrate a comment, bookmark, or reshare. |
| 3:30–5:00 | Explain the transactional outbox. Delete the test post and then its audio, show `202`, and correlate the resulting outbox row with worker completion and absence in R2. A fast worker may complete the job before you can show its intermediate states. |
| 5:00–6:00 | Summarize the 442 passing tests, persistence and shutdown results, and the reduced Docker image size. Show the documented startup command and the deployment limitations. |

The demonstration uses the API, Postman or terminal requests, and Docker. No frontend or public hosting is required.
