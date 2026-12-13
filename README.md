# Voca

A privacy-focused, audio-centric social platform backed by a
TypeScript API, PostgreSQL, object storage and reliable
asynchronous job processing.

Voca enables users to publish attributed or anonymous audio posts,
discover content, interact with other users and participate in a
moderated social environment.

The backend emphasizes data integrity, privacy enforcement,
fault-tolerant background processing and database performance.

## Technology Stack

| Layer | Technology |
| --- | --- |
| Runtime | Node.js |
| Language | TypeScript |
| HTTP Framework | Fastify |
| Database | PostgreSQL 17 |
| Data Access | Prisma Next, node-postgres |
| Queue | BullMQ |
| Queue Infrastructure | Redis 7 |
| Object Storage | Cloudflare R2 |
| Legacy Storage | Cloudinary |
| Authentication | JWT |
| Password Hashing | Argon2 |
| Media Processing | FFmpeg / FFprobe |
| Testing | Node.js Test Runner, tsx |
| Local Infrastructure | Docker Compose |
| API Development | Postman |

## System Architecture

```mermaid
flowchart TD
    Client[API Client] --> API[Fastify API]

    API --> Security[Authentication and Authorization]
    API --> RateLimit[Rate Limiting]
    RateLimit --> Redis[(Redis)]

    API --> Data[Data Access Layer]
    Data --> PG[(PostgreSQL)]

    API --> Media[Media Processing]
    Media --> Probe[FFprobe]
    Media --> R2[(Cloudflare R2)]

    Client -->|Signed Playback URL| R2

    PG -->|Pending Outbox Records| Dispatcher[Storage Deletion Dispatcher]
    Dispatcher -->|Publish Jobs| Redis
    Redis -->|BullMQ Jobs| Worker[Storage Deletion Worker]

    Worker -->|Delete Object| R2
    Worker -->|Delete Legacy Asset| Cloudinary[Cloudinary]
    Worker -->|Persist Job Outcome| PG

    Reconciler[Storage Deletion Reconciler] --> PG
    Reconciler --> Redis
```

Voca follows a modular backend architecture with separate runtime
processes for HTTP request handling, background job dispatching
and storage deletion.

PostgreSQL is the authoritative source of application state and
storage deletion job state. Redis provides queue infrastructure,
while object storage holds audio content.

## Core Features

### Authentication and User Management

- User registration and login.
- Argon2 password hashing.
- JWT-based authentication.
- Resource ownership enforcement.
- Role-based moderator authorization.
- Redis-backed authentication rate limiting.
- Public user discovery.

### Audio Management

- Multipart audio uploads.
- Streaming uploads to Cloudflare R2.
- Audio duration extraction using FFprobe.
- Draft audio management.
- Time-limited signed playback URLs.
- Legacy Cloudinary playback support.
- Asynchronous audio deletion.

### Posts and Content Discovery

- Attributed and anonymous audio posts.
- Public and private visibility settings.
- Published and unpublished states.
- Paginated public feeds.
- Category-based and tag-based discovery.
- Privacy-aware response serialization.
- Moderator-only anonymous author identification.

### Social Interactions

- Following and follower relationships.
- Comments.
- Bookmarks.
- Reshares.
- Database-enforced uniqueness for supported relationships.

### Content Moderation

- User-submitted content reports.
- Moderator-controlled report status transitions.
- Moderation action records.
- Transactional report updates.
- Restricted access to anonymous author identities.

## Engineering Highlights

### 1. Transactional Outbox Pattern

Deleting an audio record and deleting its corresponding object
from remote storage cannot be performed within a single
PostgreSQL transaction.

Voca addresses this problem using the transactional outbox pattern.

The audio deletion endpoint performs two operations within
one database transaction:

1. Creates a durable storage deletion job.
2. Deletes the eligible audio record.

The transaction either commits both operations or rolls back both.

The API returns `202 Accepted` after the transaction commits.
Remote object deletion is performed asynchronously.

```mermaid
sequenceDiagram
    participant C as Client
    participant A as API
    participant P as PostgreSQL
    participant D as Dispatcher
    participant Q as BullMQ / Redis
    participant W as Worker
    participant S as Object Storage

    C->>A: DELETE /audio/:id
    A->>P: Begin transaction
    A->>P: Lock and validate audio record
    A->>P: Insert storage deletion job
    A->>P: Delete audio record
    A->>P: Commit transaction
    A-->>C: 202 Accepted

    D->>P: Retrieve eligible outbox jobs
    D->>Q: Publish deletion job
    Q->>W: Deliver job
    W->>P: Claim processing lease
    W->>S: Delete remote object
    W->>P: Persist deletion outcome
```

### 2. Reliable Background Processing

The storage deletion subsystem consists of three logical
components:

| Component | Responsibility |
| --- | --- |
| Dispatcher | Publishes eligible PostgreSQL outbox jobs to BullMQ |
| Worker | Executes remote deletion and persists the result |
| Reconciler | Detects inconsistent or abandoned job states and supports recovery |

Reliability mechanisms include:

- Durable PostgreSQL outbox records.
- At-least-once processing semantics.
- Retry and backoff mechanisms.
- Idempotent deletion handling.
- Database row locking.
- Processing leases and lease renewal.
- Recovery from interrupted processing.
- Reconciliation between PostgreSQL and Redis.
- Persistent terminal failure states.

Current storage deletion configuration:

| Parameter | Value |
| --- | --- |
| Maximum attempts | 8 |
| Processing lease | 120 seconds |
| Lease renewal interval | 30 seconds |
| Reconciliation interval | 30 seconds |
| Reconciliation batch size | 100 |

The system does not depend on Redis being the sole durable
record of outstanding deletion work.

### 3. Data Integrity and Concurrency

Voca uses database constraints and transactional operations
to enforce application invariants.

Examples include:

- Unique email addresses and usernames.
- At most one post attached to an audio record.
- Unique follow relationships.
- Unique bookmark and reshare relationships.
- Foreign key enforcement.
- Atomic audio deletion and outbox creation.
- Transactional report status updates.
- Row-level locking for concurrent operations.
- Constraint-aware HTTP conflict responses.

### 4. Privacy and Security

Public post responses do not expose the underlying user ID
of anonymous authors.

The application retains the original author relationship
internally for ownership checks and authorized moderation.

Privacy and security mechanisms include:

- JWT signature and expiration validation.
- Argon2 password hashing.
- Resource ownership checks.
- Database-backed moderator authorization.
- Authentication rate limiting.
- Parameterized SQL queries.
- Input validation.
- Public response field filtering.
- Publication and visibility checks.
- Time-limited signed audio playback URLs.

Public audio, comment, post-category and post-tag retrieval enforce parent-post
visibility restrictions within single SQL statements.

Anonymity is enforced at the application response level;
it does not imply anonymity from authorized administrators
or the underlying database.

### 5. Database Query Optimization

Voca eliminates several N+1 query patterns through SQL joins,
anti-joins and batched data retrieval.

| Operation | Before | After |
| --- | ---: | ---: |
| Retrieve 50 followers | 51 queries | 1 query |
| Retrieve 50 following users | 51 queries | 1 query |
| Find drafts among 100 owned audio records | 101 queries | 1 query |
| Feed containing 10 named posts | 11 queries | 2 queries |
| Public audio retrieval | 2 queries | 1 query |
| Public comment retrieval | 2 queries | 1 query |

These counts describe the relevant data-access operations,
excluding separate authentication and resource-existence checks.

Optimization techniques include:

- SQL joins for follower and following retrieval.
- `NOT EXISTS` for draft audio retrieval.
- Batched author retrieval with deduplication.
- Single-statement public-resource visibility checks.
- Composite indexes for feed and follower queries.

### 6. Database Performance Benchmarking

Database indexes were evaluated using PostgreSQL
`EXPLAIN ANALYZE` with buffer statistics on a synthetic
dataset containing 495,120 application records.

| Entity | Records |
| --- | ---: |
| Users | 5,000 |
| Audio | 50,000 |
| Posts | 40,000 |
| Follow relationships | 100,000 |
| Categories | 20 |
| Tags | 100 |
| Post-category associations | 80,000 |
| Post-tag associations | 120,000 |
| Comments | 100,000 |
| **Total** | **495,120** |

Selected benchmark results:

| Query | Before | After | Observed Speedup |
| --- | ---: | ---: | ---: |
| Authenticated public feed | 10.744 ms | 0.436 ms | 24.6x |
| Guest public feed | 5.264 ms | 0.043 ms | 122.4x |
| Popular account followers | 7.571 ms | 0.832 ms | 9.1x |
| Category discovery | 8.383 ms | 1.131 ms | 7.4x |
| Deep feed pagination | 11.090 ms | 3.560 ms | 3.1x |

Permanent composite indexes:

- `Post(status, visibility, createdAt)`
- `Follow(followingId, id)`

The benchmark results are individual SQL execution measurements
from a controlled synthetic dataset. They are not production
latency guarantees, repeated-run averages or end-to-end
HTTP performance measurements.

### 7. Operational Reliability

The API includes:

- Structured application logging.
- Centralized HTTP error handling.
- Sanitized server error responses.
- PostgreSQL and Redis readiness checks.
- Graceful HTTP server shutdown.
- Resource cleanup during shutdown.
- Startup failure handling.

| Endpoint | Purpose |
| --- | --- |
| `GET /health` | Application liveness |
| `GET /ready` | PostgreSQL and Redis readiness |

## Database Design

The V1 application schema contains 14 application tables
and 43 indexes.

| Entity | Purpose |
| --- | --- |
| User | Account identity and authorization |
| Audio | Audio metadata and storage references |
| Post | Publication, visibility and anonymity |
| Comment | Post comments |
| Bookmark | Saved posts |
| Follow | Directed user relationships |
| Reshare | Post reshares |
| Category | Content classification |
| Tag | Content discovery |
| PostCategory | Post-category relationships |
| PostTag | Post-tag relationships |
| Report | Content reports |
| ModerationAction | Moderation activity |
| StorageDeletionJob | Durable storage deletion outbox |

The source schema contract is located at:

`src/prisma/contract.prisma`

Versioned migration packages and contract snapshots are
maintained under `migrations/`.

See the [V1 Database Guide](docs/Voca-V1-database.md) for
database initialization, migration and verification procedures.

## Run the Docker release

The verified release stack runs locally on `http://127.0.0.1:3002`. Follow the [Deployment Guide](docs/DEPLOYMENT.md) to configure a private R2 bucket, initialize the `v1` database, and build and start the API, dispatcher, and worker. It also covers operations and a six-minute portfolio demonstration.

## Host-run development

### Prerequisites

- Node.js 22.18 or newer.
- npm.
- Docker and Docker Compose.
- FFmpeg with `ffprobe` available on PATH.
- A Cloudflare R2 bucket and appropriate credentials.

Cloudinary configuration is needed when exercising legacy
storage operations.

### 1. Clone the Repository

```bash
git clone https://github.com/pritishsharma2006/Voca.git
cd Voca
npm ci
```

### 2. Configure Environment Variables

Create a `.env` file using `.env.example` as the template.

| Variable | Description |
| --- | --- |
| DATABASE_URL | PostgreSQL connection URL |
| JWT_SECRET | Random JWT signing secret of at least 32 bytes |
| REDIS_URL | Redis connection URL |
| R2_ACCOUNT_ID | Cloudflare account identifier |
| R2_ACCESS_KEY_ID | R2 access key identifier |
| R2_SECRET_ACCESS_KEY | R2 secret access key |
| R2_BUCKET_NAME | R2 bucket name |
| R2_ENDPOINT | S3-compatible R2 endpoint |
| CLOUDINARY_CLOUD_NAME | Legacy Cloudinary cloud name |
| CLOUDINARY_API_KEY | Legacy Cloudinary API key |
| CLOUDINARY_API_SECRET | Legacy Cloudinary API secret |
| HOST | Optional API bind address |
| PORT | Optional API port |

Local Docker Compose connection values:

```env
DATABASE_URL=postgresql://voca:voca_dev_password@localhost:5432/voca
REDIS_URL=redis://localhost:6379
HOST=127.0.0.1
PORT=3000
```

The PostgreSQL password above is intended only for the
bundled local development configuration.

Never commit real credentials or the `.env` file.

### 3. Start Infrastructure

```bash
docker compose up -d postgres redis
```

Docker Compose provides:

- PostgreSQL 17.
- Redis 7.
- Persistent PostgreSQL storage.
- Persistent Redis storage with append-only persistence.

### 4. Initialize the Database

Follow the [host-run development bootstrap](docs/Voca-V1-database.md#fresh-host-run-development-database) for an empty development database. The Docker release uses a separate database and initializer.

For an existing compatible database, inspect the migration
status and preview before applying the V1 release:

```bash
npx prisma migration check
npx prisma migration status --to v1
npx prisma db migrate --show --from '@db' --to v1
```

Apply migrations only after confirming the target database,
reviewing the migration preview and creating a suitable backup.

```bash
npx prisma db migrate --to v1
npx prisma db verify --strict
npx prisma migration status --to v1
```

Do not initialize or migrate an existing database blindly.

### 5. Start the API

```bash
npm run dev
```

Default API address:

`http://127.0.0.1:3000`

### 6. Start Background Processes

Run each command in a separate terminal using the same
intended database and Redis configuration.

Storage deletion dispatcher:

```bash
npm run dispatcher:storage
```

Storage deletion worker:

```bash
npm run worker:storage
```

These processes perform real storage deletion operations.
Inspect existing pending jobs and verify storage credentials
before starting them against a database containing real data.

### 7. Verify Application Health

```bash
curl http://127.0.0.1:3000/health
curl http://127.0.0.1:3000/ready
```

## API Overview

Protected endpoints require the following HTTP header:

```http
Authorization: Bearer <token>
```

| Area | Representative Endpoints |
| --- | --- |
| Authentication | `/auth/register`, `/auth/login`, `/auth/me` |
| Users | `/users/search`, `/users/:id` |
| Audio | `/audio`, `/audio/drafts`, `/audio/:id` |
| Posts | `/posts`, `/posts/:id` |
| Followers | `/users/:id/followers` |
| Following | `/users/:id/following` |
| Categories | `/categories`, `/categories/:categoryId/posts` |
| Tags | `/tags`, `/tags/:tagId/posts` |
| Comments | `/comments` |
| Bookmarks | `/bookmarks` |
| Follows | `/follows` |
| Reshares | `/reshares` |
| Reports | `/reports` |
| Moderation | `/moderation-actions`, `/posts/:id/identity` |
| Health | `/health`, `/ready` |

Access rules vary by endpoint and operation.

## Project Structure

```text
Voca/
├── docs/
├── migrations/
├── src/
│   ├── config/
│   ├── data/
│   ├── dispatchers/
│   ├── plugins/
│   ├── prisma/
│   ├── queues/
│   ├── reconcilers/
│   ├── routes/
│   ├── services/
│   ├── utils/
│   ├── workers/
│   ├── app.ts
│   └── server.ts
├── tests/
├── docker-compose.yml
├── package.json
├── prisma.config.ts
├── tsconfig.json
└── README.md
```

| Directory | Responsibility |
| --- | --- |
| config | Infrastructure and service configuration |
| data | Database access and transactional operations |
| dispatchers | Outbox job dispatching |
| plugins | Authentication, authorization and HTTP middleware |
| prisma | Schema contract and database runtime |
| queues | BullMQ queue configuration |
| reconcilers | Background job recovery |
| routes | HTTP endpoints |
| services | Media and storage operations |
| utils | Shared validation and database error handling |
| workers | Asynchronous job execution |
| tests | Automated application and integration tests |

## Testing and Verification

The Voca V1 release verification recorded **442 passing tests**, with zero failures or skips.

| Test Suite | Passing Tests |
| --- | ---: |
| Application and integration tests | 433 |
| Storage service unit tests | 9 |
| **Total** | **442** |

Test coverage includes:

- Authentication and authorization.
- Audio upload and playback.
- Post publication and anonymity.
- Post-category and post-tag relationship privacy.
- Social interactions.
- Content moderation.
- Transactional consistency.
- Concurrent database operations.
- Storage deletion retries and recovery.
- Redis data-loss recovery.
- Query optimization.
- Rate limiting.
- Dependency readiness.
- Graceful shutdown.

### TypeScript Verification

```bash
npx tsc --noEmit
```

### Storage Unit Tests

```bash
npm test
```

### Application Regression Tests

The complete regression suite requires dedicated test
infrastructure, including an initialized `voca_outbox_test`
database and a separate Redis instance on port 6380.

Use the dedicated test database and Redis instance. Keep integration tests away from the release stack, the main development database, and any production database.

Example PowerShell configuration:

```powershell
$env:DATABASE_URL = "postgresql://voca:voca_dev_password@localhost:5432/voca_outbox_test"
$env:REDIS_URL = "redis://127.0.0.1:6380"
$env:PORT = "3001"

npx tsx --test --test-concurrency=1 tests/*.test.mjs
```

The dedicated test database and Redis instance must already
be provisioned before running the suite.

### Production Build

```bash
npm run build
npm start
```

The HTTP API, dispatcher and worker are separate runtime
processes. Starting the HTTP API alone does not start the
background deletion subsystem.

## Documentation

- [Deployment Guide](docs/DEPLOYMENT.md)
- [Software Design Document](docs/Voca-SDD.md)
- [API Documentation](docs/Voca-API.md)
- [Postman Collection Guide](postman/README.md)
- [V1 Database Guide](docs/Voca-V1-database.md)
- [Prisma Next Configuration Notes](prisma-next.md)

## Known Limitations

- Account deletion is currently disabled.
- Feed pagination uses offset-based pagination.
- Follower and following retrieval is capped.
- Storage deletion uses at-least-once processing rather
  than exactly-once delivery.
- Previously issued signed URLs may remain usable until
  expiration while the referenced object still exists.
- Full historical migration replay has a known limitation;
  a verified alternative bootstrap procedure is documented.
- Live legacy Cloudinary deletion has not been independently
  verified end to end.
- Production-scale throughput and distributed load testing
  have not yet been established.
- Prisma Next uses release-candidate dependencies. The isolated Docker runtime audit and remaining build/migration tooling findings are documented in the [deployment guide](docs/DEPLOYMENT.md#security-and-limitations).
- The dispatcher and worker do not have independent Docker health checks.

## Project Status

Voca V1 is a deployment-ready backend portfolio project. The isolated Docker release has verified real R2 upload, playback and asynchronous deletion, PostgreSQL and Redis persistence, and graceful shutdown. The repository does not provide a publicly hosted production service.

## Author

Pritish Kumar Sharma

GitHub: [pritishsharma2006](https://github.com/pritishsharma2006)
