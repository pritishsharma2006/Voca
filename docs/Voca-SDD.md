# Voca - Software Design Document

| Property | Value |
| --- | --- |
| Project | Voca |
| Document | Software Design Document |
| Version | 1.0 |
| Author | Pritish Kumar Sharma |
| Architecture | Modular backend with asynchronous workers |
| Implementation baseline | 4276ee9 |
| Status | V1 release verified in isolated Docker Compose |

---

## 1. Introduction

### 1.1 Purpose

Voca is a privacy-focused, audio-centric social platform
designed to support attributed and anonymous content
publication, social interactions and content moderation.

This document describes the architecture, component design,
database structure, communication patterns, reliability
mechanisms and engineering decisions behind the Voca backend.

### 1.2 Design Objectives

The primary objectives are:

- Maintain application data integrity.
- Enforce publication, visibility and ownership restrictions.
- Protect anonymous author identities in public responses.
- Reliably manage audio objects stored outside the database.
- Recover asynchronous work after infrastructure failures.
- Minimize unnecessary database queries.
- Support independent API and background process lifecycles.
- Maintain a testable and maintainable backend architecture.

### 1.3 Scope

V1 focuses on backend functionality.

It includes authentication, user management, audio storage,
post publication, content discovery, social relationships,
moderation and asynchronous storage deletion.

Frontend development, recommendation algorithms, real-time
communication and multi-region deployment are outside the
current implementation scope.

---

## 2. System Requirements

### 2.1 Functional Requirements

| ID | Requirement |
| --- | --- |
| FR-01 | Register and authenticate users |
| FR-02 | Upload audio and extract duration |
| FR-03 | Retrieve unpublished draft audio |
| FR-04 | Publish attributed or anonymous audio posts |
| FR-05 | Enforce publication and visibility restrictions |
| FR-06 | Discover public content through feeds |
| FR-07 | Discover posts through categories and tags |
| FR-08 | Follow and unfollow users |
| FR-09 | Create and manage comments |
| FR-10 | Bookmark and reshare posts |
| FR-11 | Report inappropriate content |
| FR-12 | Support authorized moderation |
| FR-13 | Reliably delete eligible audio objects |
| FR-14 | Expose application health and readiness |
| FR-15 | Recover interrupted background operations |

### 2.2 Non-Functional Requirements

| Category | Design Requirement |
| --- | --- |
| Security | Authenticate users and authorize protected operations |
| Privacy | Prevent unauthorized author identity disclosure |
| Consistency | Preserve database invariants during concurrent operations |
| Reliability | Persist outstanding deletion work independently of Redis |
| Recoverability | Recover missing queue jobs and expired processing claims |
| Performance | Avoid unnecessary database round trips |
| Maintainability | Separate HTTP, data access and background processing |
| Testability | Support isolated unit and integration testing |
| Operability | Provide logging, health checks and graceful shutdown |

These requirements describe design objectives and implemented
mechanisms, not externally validated production service-level
agreements.

---

## 3. Technology Architecture

| Component | Technology |
| --- | --- |
| Application runtime | Node.js |
| Programming language | TypeScript |
| HTTP server | Fastify |
| Relational database | PostgreSQL 17 |
| ORM and schema tooling | Prisma Next |
| Direct database access | node-postgres |
| Background queue | BullMQ |
| Queue infrastructure | Redis 7 |
| Primary object storage | Cloudflare R2 |
| Legacy object storage | Cloudinary |
| Media metadata extraction | FFprobe |
| Authentication | JSON Web Tokens |
| Password hashing | Argon2 |
| Infrastructure provisioning | Docker Compose |
| Automated testing | Node.js Test Runner and tsx |

---

## 4. High-Level System Architecture

### 4.1 Architecture Overview

```mermaid
flowchart TD
    Client[API Client]

    subgraph Application
        API[Fastify HTTP API]
        Auth[Authentication and Authorization]
        RateLimit[Rate Limiting]
        Routes[Route Handlers]
        Data[Data Access Layer]
        Media[Media and Storage Services]
    end

    subgraph Infrastructure
        PG[(PostgreSQL)]
        Redis[(Redis)]
        R2[(Cloudflare R2)]
        Cloudinary[Legacy Cloudinary]
    end

    subgraph BackgroundProcessing
        Dispatcher[Outbox Dispatcher]
        Reconciler[Reconciliation Logic]
        Worker[Storage Deletion Worker]
    end

    Client --> API
    API --> Auth
    API --> RateLimit
    RateLimit --> Redis
    Auth --> Routes
    Routes --> Data
    Routes --> Media
    Data --> PG
    Media --> R2

    Client -->|Signed playback URL| R2

    Dispatcher -->|Claim durable jobs| PG
    Dispatcher -->|Publish queue jobs| Redis
    Dispatcher --> Reconciler

    Redis -->|BullMQ delivery| Worker
    Worker -->|Claim and update job state| PG
    Worker -->|Delete object| R2
    Worker -->|Delete legacy asset| Cloudinary

    Reconciler --> PG
    Reconciler --> Redis
```

### 4.2 Architectural Style

Voca uses a modular backend architecture with independent
background processing processes.

The system is not divided into independently deployed
business-domain microservices.

The API contains the application domains, while asynchronous
storage deletion is delegated to dedicated runtime processes.

### 4.3 Runtime Processes

| Process | Responsibility |
| --- | --- |
| API | HTTP requests and application operations |
| Dispatcher | Outbox claiming, queue publication and reconciliation |
| Worker | Asynchronous remote storage deletion |

The reconciler is a logical component executed periodically
inside the dispatcher process. It is not a fourth independent
runtime service.

### 4.4 Sources of Truth

PostgreSQL is authoritative for:

- User identities.
- Application relationships.
- Post visibility and publication state.
- Audio metadata.
- Storage deletion job state.

Object storage is authoritative for the actual audio objects.

Redis maintains transient execution and scheduling information
for BullMQ and rate-limiting state.

Redis is not the sole durable record of outstanding storage
deletion work.

---

## 5. Component-Level Design

### 5.1 HTTP API

The Fastify application is responsible for:

- Request routing.
- Authentication.
- Authorization.
- Input validation.
- Response serialization.
- Rate limiting.
- Error handling.
- Health and readiness endpoints.

Route handlers delegate persistence operations to the data
access layer.

### 5.2 Data Access Layer

The data access layer uses two database access approaches:

1. Prisma Next for supported relational operations.
2. Parameterized PostgreSQL queries for operations requiring
   explicit SQL, joins, row locking or transaction control.

Direct SQL is used where precise control over database
behavior is required.

### 5.3 Media and Storage Services

The storage service abstracts audio object operations.

Its responsibilities include:

- Uploading audio objects.
- Generating signed playback URLs.
- Deleting remote audio objects.
- Validating storage object identifiers.
- Translating storage failures into application errors.

FFprobe is used to determine audio duration.

### 5.4 Background Processing

Background processing separates remote object deletion from
the HTTP request lifecycle.

The subsystem consists of:

- A durable PostgreSQL outbox.
- A polling dispatcher.
- A BullMQ queue.
- A storage deletion worker.
- Periodic reconciliation logic.

---

## 6. Database Design

### 6.1 Entity Relationship Diagram

```mermaid
erDiagram
    USER ||--o{ AUDIO : owns
    USER ||--o{ POST : authors
    AUDIO ||--o| POST : attached_to

    USER ||--o{ COMMENT : writes
    POST ||--o{ COMMENT : contains

    USER ||--o{ BOOKMARK : creates
    POST ||--o{ BOOKMARK : bookmarked_by

    USER ||--o{ RESHARE : creates
    POST ||--o{ RESHARE : reshared_by

    USER ||--o{ FOLLOW : follower
    USER ||--o{ FOLLOW : following

    POST ||--o{ POST_CATEGORY : classified_by
    CATEGORY ||--o{ POST_CATEGORY : contains

    POST ||--o{ POST_TAG : tagged_by
    TAG ||--o{ POST_TAG : contains

    USER ||--o{ REPORT : submits
    POST ||--o{ REPORT : receives

    REPORT ||--o{ MODERATION_ACTION : has
    USER ||--o{ MODERATION_ACTION : performs

    STORAGE_DELETION_JOB {
        int id PK
        string storageProvider
        string storageKey
        string cloudinaryPublicId
        string status
        int attempts
        timestamp availableAt
        timestamp lockedAt
        string lockedBy
        string lastError
        timestamp createdAt
        timestamp completedAt
    }
```

StorageDeletionJob intentionally has no foreign key to Audio.

The job must remain available after the associated audio
record has been deleted.

### 6.2 Entity Responsibilities

| Entity | Responsibility |
| --- | --- |
| User | Identity, credentials and authorization role |
| Audio | Audio ownership and storage metadata |
| Post | Publication, visibility and anonymity |
| Comment | User comments on posts |
| Bookmark | Saved post relationships |
| Follow | Directed relationships between users |
| Reshare | Post reshare relationships |
| Category | Content classification |
| PostCategory | Many-to-many post-category association |
| Tag | Content discovery label |
| PostTag | Many-to-many post-tag association |
| Report | User-submitted content reports |
| ModerationAction | Recorded moderation activity |
| StorageDeletionJob | Durable asynchronous deletion work |

### 6.3 Database Invariants

The schema enforces the following structural invariants:

- Every user has a unique username.
- Every user has a unique email address.
- An audio record can be attached to at most one post.
- A user cannot create duplicate bookmarks for the same post.
- A user cannot create duplicate reshares for the same post.
- A directed follow relationship must be unique.
- Category names are unique.
- Tag names are unique.
- Post-category associations are unique.
- Post-tag associations are unique.
- Foreign keys enforce valid relational references.

Additional business rules are enforced by application logic.

Examples include valid report status transitions, preventing
self-following and checking post visibility.

### 6.4 Important Constraints

| Model | Constraint |
| --- | --- |
| User | UNIQUE(username) |
| User | UNIQUE(email) |
| Post | UNIQUE(audioId) |
| Bookmark | UNIQUE(userId, postId) |
| Follow | UNIQUE(followerId, followingId) |
| Reshare | UNIQUE(userId, postId) |
| Category | UNIQUE(name) |
| Tag | UNIQUE(name) |
| PostCategory | PRIMARY KEY(postId, categoryId) |
| PostTag | PRIMARY KEY(postId, tagId) |

### 6.5 Database Baseline

The verified V1 database contains:

- 14 application tables.
- 43 application indexes.
- 41 application constraints.
- 12 application sequences.

The orphan postListen table is excluded from V1.

---

## 7. Authentication and Authorization

### 7.1 Registration

Registration validates user input and hashes the supplied
password before persisting the account.

Password hashes are generated using Argon2.

Database uniqueness constraints protect against concurrent
registration attempts using duplicate usernames or emails.

### 7.2 Authentication Flow

```mermaid
sequenceDiagram
    participant C as Client
    participant A as API
    participant P as PostgreSQL

    C->>A: Login credentials
    A->>A: Validate request
    A->>P: Retrieve account
    P-->>A: Account and password hash
    A->>A: Verify password using Argon2

    alt Valid credentials
        A->>A: Generate signed JWT
        A-->>C: Authentication response
    else Invalid credentials
        A-->>C: Authentication failure
    end
```

### 7.3 JWT Configuration

The authentication subsystem uses:

- HS256 signing.
- A signing secret of at least 32 bytes.
- A 24-hour token lifetime.
- Required token expiration validation.

Protected requests provide the token using:

    Authorization: Bearer <token>

### 7.4 Authorization

Authentication establishes the identity of the requester.

Authorization determines whether that identity is permitted
to perform a particular operation.

Voca enforces authorization through:

- Resource ownership checks.
- Moderator role checks.
- Publication and visibility restrictions.
- Route-specific access policies.

Moderator authorization is checked against the current
database-backed user role.

### 7.5 Rate Limiting

Redis-backed rate limiting protects authentication endpoints.

| Operation | Limit |
| --- | --- |
| Registration | 5 requests per 15 minutes |
| Login | 10 requests per minute |

Protected rate-limited operations fail closed when the
required Redis rate-limiting infrastructure is unavailable.

---

## 8. Audio Lifecycle

### 8.1 Audio Upload

New audio uploads use Cloudflare R2.

The upload workflow validates the multipart request,
processes the incoming audio stream, uploads the object and
extracts its duration.

```mermaid
sequenceDiagram
    participant C as Client
    participant A as API
    participant M as Media Service
    participant S as R2
    participant P as PostgreSQL

    C->>A: Authenticated multipart audio upload
    A->>A: Validate request and media type

    par Storage upload
        A->>S: Stream audio object
        S-->>A: Storage object key
    and Metadata extraction
        A->>M: Process audio stream
        M-->>A: Audio duration
    end

    A->>P: Persist audio metadata
    P-->>A: Audio record
    A-->>C: 201 Created
```

The media service uses a temporary file for duration
extraction through FFprobe.

The API attempts to clean up the uploaded object when
subsequent processing or metadata persistence fails.

This compensating cleanup is best effort. It is not a
distributed transaction with object storage.

### 8.2 Storage Identifiers

New R2 objects use generated UUID-based keys.

Example:

    audio/550e8400-e29b-41d4-a716-446655440000

Generated identifiers avoid relying on user-supplied filenames
as remote object keys.

### 8.3 Draft Audio

An audio record is considered a draft when it is not attached
to any post.

Draft retrieval is scoped to the authenticated owner.

An audio attached to an unpublished or private post is not
considered a draft.

### 8.4 Post Publication

An eligible audio record can be attached to a post.

The API verifies:

- The audio record exists.
- The requester owns the audio.
- The audio is not already attached to another post.
- The requested post attributes are valid.

A database uniqueness constraint on Post.audioId prevents
concurrent requests from attaching the same audio to
multiple posts.

### 8.5 Audio Playback

For publicly accessible R2 audio, the API generates a
time-limited signed URL.

```mermaid
sequenceDiagram
    participant C as Client
    participant A as API
    participant P as PostgreSQL
    participant S as R2

    C->>A: Request audio metadata
    A->>P: Query audio and public parent post

    alt Published public post exists
        P-->>A: Eligible audio metadata
        A->>A: Generate signed playback URL
        A-->>C: Audio metadata and signed URL
        C->>S: Retrieve audio using signed URL
        S-->>C: Audio content
    else Audio is unavailable
        A-->>C: 404 Not Found
    end
```

The default playback URL lifetime is 3,600 seconds.

Legacy Cloudinary audio uses its existing audio reference.

Signed URLs reduce the need for the API server to proxy
audio playback traffic.

### 8.6 Audio Deletion

Audio deletion is permitted only when ownership and
attachment restrictions are satisfied.

The database operation is completed synchronously, while
remote object deletion is executed asynchronously.

---

## 9. Transactional Outbox Pattern

### 9.1 Problem Statement

PostgreSQL and remote object storage are independent systems.

Deleting an audio database record and deleting the remote
object cannot be committed as a single local database
transaction.

A direct implementation introduces failure scenarios.

| Operation Order | Failure Scenario |
| --- | --- |
| Delete database record first | Remote object may remain without a durable reference |
| Delete remote object first | Database record may reference missing audio |
| Delete record, then enqueue | Process may crash before publishing the queue job |

### 9.2 Design Decision

Voca uses the transactional outbox pattern.

The audio record deletion and creation of a durable deletion
job occur within the same PostgreSQL transaction.

The external storage operation is deferred until after the
transaction commits.

### 9.3 Transaction Workflow

```mermaid
sequenceDiagram
    participant C as Client
    participant A as API
    participant P as PostgreSQL

    C->>A: DELETE /audio/:id
    A->>P: BEGIN
    A->>P: Lock audio row FOR UPDATE
    A->>P: Validate ownership and attachment state

    alt Eligible audio
        A->>P: Insert storage deletion outbox record
        A->>P: Delete audio record
        A->>P: COMMIT
        A-->>C: 202 Accepted
    else Invalid operation
        A->>P: ROLLBACK
        A-->>C: Appropriate client error
    end
```

The outbox record contains the information needed to delete
the remote object even after the audio record no longer exists.

### 9.4 Outbox Record Structure

| Field | Purpose |
| --- | --- |
| id | Durable job identifier |
| storageProvider | Remote storage provider |
| storageKey | R2 object identifier |
| cloudinaryPublicId | Legacy Cloudinary identifier |
| status | Current processing state |
| attempts | Number of successful worker claims |
| availableAt | Earliest dispatcher eligibility time |
| lockedAt | Current claim or lease timestamp |
| lockedBy | Claim ownership token |
| lastError | Most recently recorded failure or recovery reason |
| createdAt | Job creation timestamp |
| completedAt | Successful completion timestamp |

### 9.5 Atomicity Guarantee

The transaction guarantees that:

- The audio record is deleted and the outbox record exists; or
- Neither database operation is committed.

It does not guarantee immediate remote deletion.

A successful HTTP response indicates that the deletion
request has been durably accepted.

---

## 10. Storage Deletion State Machine

### 10.1 States

| State | Meaning |
| --- | --- |
| PENDING | Durable job awaiting dispatch |
| DISPATCHING | Dispatcher has claimed the job |
| DISPATCHED | Job has been published or is eligible for queue retry |
| PROCESSING | Worker has claimed the job |
| COMPLETED | Remote deletion succeeded and completion was recorded |
| FAILED | Job reached a terminal failure condition |

### 10.2 State Transitions

```mermaid
stateDiagram-v2
    [*] --> PENDING

    PENDING --> DISPATCHING: Dispatcher claim
    DISPATCHING --> DISPATCHED: Publication recorded

    DISPATCHING --> PENDING: Publication failure
    DISPATCHING --> PENDING: Claim expiration

    PENDING --> PROCESSING: Existing queue delivery
    DISPATCHING --> PROCESSING: Early queue delivery
    DISPATCHED --> PROCESSING: Worker claim

    PROCESSING --> PROCESSING: Expired lease reclaimed
    PROCESSING --> DISPATCHED: Retryable failure
    PROCESSING --> COMPLETED: Successful deletion
    PROCESSING --> FAILED: Final processing failure

    DISPATCHED --> PENDING: Reconciliation
    PROCESSING --> PENDING: Expired lease reconciliation

    PENDING --> FAILED: Exhausted attempts
    DISPATCHED --> FAILED: Exhausted attempts

    COMPLETED --> [*]
    FAILED --> [*]
```

This diagram describes permitted application-level
transitions. Each transition is subject to its corresponding
database predicates and ownership checks.

### 10.3 Ownership Tokens

Dispatcher and worker claims use generated ownership tokens.

Each token combines a process identifier with a unique
claim identifier.

A new token is generated for each claim.

The token prevents an earlier claim from modifying a job
after ownership has changed.

Conditional updates check the expected job status and
ownership token before changing state.

---

## 11. Dispatcher Design

### 11.1 Responsibility

The dispatcher transfers durable PostgreSQL outbox work
into the BullMQ queue.

It is responsible for:

- Recovering expired dispatcher claims.
- Claiming eligible pending records.
- Publishing queue jobs.
- Recording successful publication.
- Scheduling another dispatch attempt after failure.
- Periodically invoking reconciliation.

### 11.2 Configuration

| Parameter | Value |
| --- | --- |
| Batch size | 10 |
| Polling interval | 2,000 ms |
| Claim timeout | 60,000 ms |
| Dispatch retry delay | 5,000 ms |

### 11.3 Atomic Job Claiming

The dispatcher uses a common table expression and
FOR UPDATE SKIP LOCKED.

Simplified SQL:

```sql
WITH selected_jobs AS (
    SELECT id
    FROM public."storageDeletionJob"
    WHERE status = 'PENDING'
      AND "availableAt" <= NOW()
    ORDER BY id
    LIMIT $1
    FOR UPDATE SKIP LOCKED
)
UPDATE public."storageDeletionJob" AS job
SET status = 'DISPATCHING',
    "lockedAt" = NOW(),
    "lockedBy" = $2
FROM selected_jobs
WHERE job.id = selected_jobs.id
RETURNING job.id, job."lockedBy";
```

The selection and state update occur within one SQL statement.

FOR UPDATE locks selected rows.

SKIP LOCKED allows another dispatcher to skip rows currently
locked by a competing database operation.

This supports concurrent claiming without requiring every
dispatcher to wait for the same selected rows.

### 11.4 Queue Publication

The dispatcher publishes a BullMQ job containing only the
durable outbox identifier.

Example payload:

```json
{
  "outboxId": 42
}
```

The corresponding deterministic queue job identifier is:

    storage-deletion-42

The queue job name is:

    delete-audio

The worker retrieves the actual storage metadata from
PostgreSQL instead of trusting duplicated metadata in Redis.

### 11.5 Publication Confirmation

After successful queue publication, the dispatcher attempts
to transition the database record to DISPATCHED.

The update succeeds only if:

- The record remains DISPATCHING.
- The dispatcher still owns the claim token.

This prevents an outdated dispatcher from overwriting a
newer worker state.

### 11.6 Early Worker Delivery

Queue publication and database publication confirmation
are separate operations.

A worker may receive the queue job before the dispatcher
records the DISPATCHED state.

```mermaid
sequenceDiagram
    participant D as Dispatcher
    participant P as PostgreSQL
    participant Q as BullMQ
    participant W as Worker

    D->>P: Claim job as DISPATCHING
    D->>Q: Publish job
    Q->>W: Deliver job immediately
    W->>P: Claim as PROCESSING
    P-->>W: Worker ownership token
    D->>P: Conditional DISPATCHED update
    P-->>D: Zero rows updated
    W->>W: Continue processing
```

The worker is permitted to claim PENDING, DISPATCHING or
DISPATCHED records when the attempt budget allows it.

The dispatcher confirmation cannot overwrite PROCESSING
because its expected status and ownership token no longer
match.

### 11.7 Dispatch Failure

If queue publication fails, the dispatcher conditionally
returns the record to PENDING.

It also:

- Clears the dispatcher ownership token.
- Clears the claim timestamp.
- Records a bounded error message.
- Delays the next eligible dispatch by five seconds.

Dispatch failures do not increment the worker processing
attempt counter.

### 11.8 Expired Dispatcher Claims

A dispatcher may terminate after claiming a record.

DISPATCHING records whose claim timestamp is at least
60 seconds old are returned to PENDING.

A deterministic queue job identifier helps prevent
duplicate queue entries while the existing identifier
remains retained in BullMQ.

---

## 12. BullMQ Queue Design

### 12.1 Queue Configuration

| Property | Value |
| --- | --- |
| Queue name | storage-deletion |
| Job name | delete-audio |
| Payload | outboxId |
| Maximum configured queue attempts | 8 |
| Backoff strategy | Exponential |
| Initial backoff delay | 5 seconds |
| Completed job age retention | 7 days |
| Completed job count retention | 10,000 |
| Failed job removal | Disabled |

### 12.2 Deterministic Job Identifiers

Each queue job identifier is derived from its PostgreSQL
outbox identifier.

    storage-deletion-{outboxId}

This allows dispatch and reconciliation operations to
locate the corresponding Redis job.

Deterministic identifiers provide queue-level deduplication
while the identifier exists in Redis.

They do not provide permanent exactly-once execution.

### 12.3 Queue and Database Attempt Counters

BullMQ maintains its own execution attempt information.

PostgreSQL maintains a separate durable processing attempt
counter.

The database counter is incremented whenever a worker
successfully claims a job.

This prevents Redis job recreation from resetting the
durable processing attempt budget.

---

## 13. Worker Design

### 13.1 Responsibility

The worker consumes BullMQ jobs and executes remote
storage deletion.

Its responsibilities include:

- Validating the outbox identifier.
- Atomically claiming the durable job.
- Maintaining a processing lease.
- Executing provider-specific deletion.
- Recording successful completion.
- Recording retryable or terminal failures.

### 13.2 Configuration

| Parameter | Value |
| --- | --- |
| Worker concurrency | 5 |
| Maximum processing attempts | 8 |
| Processing lease | 120 seconds |
| Lease renewal interval | 30 seconds |

Concurrency is configured per worker process.

It is not a measured system-wide throughput guarantee.

### 13.3 Atomic Worker Claim

The worker claims a record using a conditional UPDATE.

A claim is allowed when:

- The record exists.
- The durable attempt count is below eight.
- The record is PENDING, DISPATCHING or DISPATCHED; or
- The record is PROCESSING with an expired lease.

A successful claim:

- Sets status to PROCESSING.
- Generates a new ownership token.
- Records the current database timestamp.
- Increments the durable attempt count.
- Returns the required storage metadata.

A failed claim does not authorize remote deletion.

If the record is already COMPLETED, the worker returns
success without deleting the object again.

Other unsuccessful claim conditions result in an error.

### 13.4 Processing Lease

The processing lease represents temporary ownership of a
durable job.

The worker periodically renews the lease by updating
lockedAt.

Lease renewal requires the record to remain PROCESSING
with the same ownership token.

```mermaid
sequenceDiagram
    participant W as Worker
    participant P as PostgreSQL
    participant S as Object Storage

    W->>P: Claim job
    P-->>W: Ownership token

    par Remote operation
        W->>S: Delete object
        S-->>W: Deletion result
    and Lease maintenance
        loop Every 30 seconds while processing
            W->>P: Renew lease using ownership token
            P-->>W: Renewal result
        end
    end

    W->>P: Record completion conditionally
    W->>W: Stop lease maintenance
```

If renewal fails because ownership has changed, lease
maintenance stops.

A lost lease does not forcibly cancel an already-running
remote storage request.

Consequently, overlapping remote deletion attempts remain
possible after lease expiration.

### 13.5 Provider-Specific Deletion

#### Cloudflare R2

The worker requires a valid storageKey.

It delegates deletion to the R2 audio storage service.

#### Cloudinary

The worker requires cloudinaryPublicId.

It invokes Cloudinary deletion using the video resource
type, which is used for legacy audio assets.

Both "ok" and "not found" responses are treated as
successful deletion outcomes.

#### Unsupported Providers

An unsupported storage provider results in a processing
error.

### 13.6 Successful Completion

After remote deletion succeeds, the worker conditionally
updates the database record.

The update:

- Sets status to COMPLETED.
- Records completedAt.
- Clears lockedAt.
- Clears lockedBy.
- Clears lastError.

The update requires the expected PROCESSING status and
worker ownership token.

### 13.7 Processing Failure

A failed remote deletion is classified using both the
durable attempt count and BullMQ attempt information.

For a retryable failure:

- Status becomes DISPATCHED.
- Ownership information is cleared.
- The error message is recorded.
- The error is propagated to BullMQ.

BullMQ schedules the retry according to its backoff policy.

For a final failure:

- Status becomes FAILED.
- Ownership information is cleared.
- The error message is retained.
- The failure is propagated to BullMQ.

### 13.8 Idempotency

The remote deletion operation is designed to tolerate
repeated execution.

Deleting an already absent object is an acceptable
successful outcome.

Database ownership checks prevent outdated workers from
overwriting newer durable job states.

These mechanisms support at-least-once processing.

They do not establish exactly-once remote execution.

---

## 14. Reconciliation Design

### 14.1 Purpose

The dispatcher and worker cannot atomically update both
PostgreSQL and Redis.

A job may become inconsistent across these systems due to:

- Redis data loss.
- Dispatcher termination.
- Worker termination.
- Queue job retention or removal.
- Database update failures.
- Expired processing leases.

Reconciliation detects selected inconsistencies and
attempts to recover outstanding work.

### 14.2 Configuration

| Parameter | Value |
| --- | --- |
| Reconciliation interval | 30 seconds |
| Candidate batch size | 100 |
| PostgreSQL advisory lock identifier | 82027001 |

Reconciliation is executed by the dispatcher loop.

The first reconciliation cycle is eligible immediately
after dispatcher startup.

### 14.3 Candidate Selection

The reconciler scans:

- DISPATCHED records.
- PROCESSING records with missing or expired leases.
- PENDING records with exhausted processing attempts.

Candidates are ordered by identifier.

A process-local scan cursor allows subsequent batches to
continue through the candidate set.

The cursor returns to the beginning after reaching the end
of the current scan.

### 14.4 Reconciliation Decision Flow

```mermaid
flowchart TD
    A[Select reconciliation candidate] --> B{Redis publisher ready?}

    B -->|No| C[Defer reconciliation]
    B -->|Yes| D{Corresponding queue job exists?}

    D -->|Yes| E{Queue job terminal?}
    E -->|No| F[Leave queue job unchanged]
    E -->|Yes| G{Attempts exhausted?}

    G -->|Yes| H[Conditionally mark FAILED]
    G -->|No| I[Remove terminal queue job]
    I --> J[Conditionally reset to PENDING]

    D -->|No| K{Attempts exhausted?}
    K -->|Yes| H
    K -->|No| J
```

A terminal BullMQ job is one whose state is completed
or failed.

Jobs in other queue states are left for BullMQ to execute
or recover.

### 14.5 Missing Redis Jobs

If a corresponding queue job is absent and the durable
attempt budget remains available, the database record is
conditionally reset to PENDING.

The dispatcher can then publish it again.

This enables recovery when Redis loses queue data.

### 14.6 Terminal Redis Jobs

A terminal Redis job may exist while the PostgreSQL record
remains non-terminal.

If the attempt budget remains available:

1. Remove the terminal queue job.
2. Conditionally reset the database record to PENDING.
3. Allow the dispatcher to recreate the queue job.

Removing the old terminal job permits reuse of its
deterministic identifier.

If the attempt budget is exhausted, the database record
is conditionally marked FAILED.

### 14.7 Conditional Reconciliation Updates

Reconciliation updates compare:

- Job identifier.
- Previously observed status.
- Previously observed attempt count.
- Previously observed ownership token.
- Current processing lease eligibility.
- Durable attempt budget.

These checks reduce the risk of overwriting state that
changed after candidate selection.

### 14.8 Advisory Lock

The reconciler acquires a PostgreSQL session-level advisory
lock before processing a batch.

The lock is obtained using pg_try_advisory_lock.

If another cooperating reconciler owns the lock, the current
cycle returns without processing a batch.

The connection holding the advisory lock remains checked
out until reconciliation completes.

The lock is released in a finally block.

A connection is discarded if safe lock release cannot be
confirmed.

This serializes cooperating reconciliation batches.

It does not lock Redis or prevent ordinary dispatcher and
worker operations from executing concurrently.

---

## 15. Failure Recovery

### 15.1 Failure Matrix

| Failure | Recovery Mechanism |
| --- | --- |
| API fails before transaction commit | PostgreSQL transaction rollback |
| API terminates after commit | Durable outbox remains available |
| Redis unavailable during publication | Return job to PENDING with dispatch delay |
| Dispatcher terminates after claim | Recover expired DISPATCHING claim |
| Dispatcher terminates after publication | Deterministic job ID and conditional state updates |
| Worker terminates after claim | Processing lease expiration and queue recovery |
| Worker terminates after remote deletion | Repeated idempotent deletion attempt |
| Remote storage temporarily unavailable | Queue retries with exponential backoff |
| Redis queue data lost | PostgreSQL-based reconciliation |
| Database completion update fails | Queue retry and reconciliation |
| Processing attempts exhausted | Durable FAILED state |
| Reconciliation encounters an error | Log failure and retry in a later cycle |

### 15.2 Redis Data-Loss Recovery

```mermaid
sequenceDiagram
    participant P as PostgreSQL
    participant Q as Redis / BullMQ
    participant R as Reconciler
    participant D as Dispatcher
    participant W as Worker

    Note over P,Q: Outstanding deletion job exists
    Note over Q: Queue data is lost

    R->>P: Scan durable candidates
    R->>Q: Look up deterministic job ID
    Q-->>R: Job missing
    R->>P: Conditionally reset to PENDING

    D->>P: Claim pending job
    D->>Q: Recreate queue job
    Q->>W: Deliver job
    W->>P: Claim durable job
    W->>W: Execute remote deletion
    W->>P: Record completion
```

Recovery depends on PostgreSQL remaining available and
retaining the durable outbox record.

### 15.3 Crash After Remote Deletion

A worker may delete the remote object and terminate before
recording completion in PostgreSQL.

The durable record may remain PROCESSING until recovery.

A later worker can repeat the remote deletion operation.

Because an already absent object is an acceptable outcome,
the repeated attempt can complete the durable job.

### 15.4 Delivery Semantics

Voca provides durable work tracking with at-least-once
processing semantics.

A remote operation may execute more than once.

The system combines:

- Durable outbox records.
- Conditional claims.
- Ownership tokens.
- Processing leases.
- Deterministic queue identifiers.
- Idempotent remote operations.
- Reconciliation.

The combination improves reliability without claiming a
distributed exactly-once transaction.

---

## 16. Concurrency and Data Consistency

### 16.1 Row-Level Locking

PostgreSQL row-level locking is used where concurrent
operations must coordinate access to an existing record.

Examples include:

- Audio deletion.
- Dispatcher job claiming.
- Report status transitions.
- Report deletion.

### 16.2 Concurrent Audio Publication

Two requests may attempt to create posts using the same
audio record.

An application-level existence check alone is insufficient
because both requests may observe the audio as available.

The unique constraint on Post.audioId provides the final
database-level protection.

Constraint-aware error handling translates the conflicting
operation into an appropriate HTTP conflict response.

### 16.3 Concurrent Social Operations

Bookmarks, reshares and follow relationships use composite
uniqueness constraints.

These constraints protect against duplicate relationships
even when requests execute concurrently.

### 16.4 Report Status Transitions

Report status transitions follow the application-defined
state machine.

```mermaid
stateDiagram-v2
    [*] --> pending
    pending --> reviewed
    pending --> resolved
    reviewed --> resolved
    resolved --> [*]
```

The report update operation locks the report record and
validates the requested transition.

The status update and corresponding moderation action
creation occur within the same database transaction.

Invalid transitions are rejected.

### 16.5 Report Deletion

Report deletion verifies:

- Report existence.
- Requester ownership.
- Pending report status.
- Absence of existing moderation actions.

The operation uses a database transaction and row locking
to coordinate with concurrent moderation operations.

### 16.6 Consistency Model

Application metadata uses PostgreSQL transactional
consistency.

Remote object deletion uses asynchronous eventual
consistency.

The application does not attempt to implement a distributed
transaction across PostgreSQL, Redis and object storage.

---

## 17. Privacy and Anonymity

### 17.1 Anonymous Posts

Anonymous posts retain their author relationship internally.

Public serialization removes the underlying userId.

For anonymous posts, author information is not included in
the public post representation.

For attributed posts, the public author representation is
limited to the selected public identity fields.

### 17.2 Feed Access Policy

Public feed retrieval distinguishes between authenticated
and unauthenticated clients.

| Feed Client | Eligible Posts |
| --- | --- |
| Authenticated | Published public posts |
| Unauthenticated | Published public anonymous posts |

The same feed policy applies to category and tag discovery.

Individual public post retrieval has its own access rules
and can expose attributed published public posts.

The guest feed restriction is not a universal restriction
on every public endpoint.

### 17.3 Visibility Enforcement

Public post retrieval requires:

    status = published
    visibility = public

Private and unpublished posts are excluded from public
content retrieval.

### 17.4 Public Audio Access

Public audio retrieval requires an associated published
public post.

The database query joins the audio and post tables and
checks the visibility conditions in the same SQL statement.

Draft audio is not publicly accessible through this path.

### 17.5 Public Comment Access

Public comment retrieval requires the associated post to be:

- Published.
- Public.
- Non-anonymous.

Comments are disabled for anonymous posts.

### 17.6 Post Relationship Privacy

Public post-category and post-tag relationship retrieval
requires the associated post to be published and public.

Both named and anonymous published public posts are eligible.

The data access layer uses parameterized SQL joins to retrieve
the relationship and enforce parent-post visibility within
a single database statement.

Private posts, unpublished posts and nonexistent relationships
return 404 Not Found through the public lookup endpoints.

Authentication does not bypass these public visibility rules.

Owner-authorized relationship deletion uses a separate,
unrestricted relationship lookup after verifying ownership.

This allows owners to remove relationships from their private
and unpublished posts without exposing restricted metadata
through public endpoints.

The implementation is verified by 16 mocked regression tests
and 32 PostgreSQL integration tests.

### 17.7 Moderator Access

Authorized moderators can retrieve the underlying author
identity of anonymous posts.

This supports content moderation while keeping the identity
out of ordinary public responses.

### 17.8 Privacy Boundaries

Application-level anonymity does not guarantee anonymity
against database administrators, infrastructure operators
or authorized moderators.

A signed URL issued before a visibility change may remain
usable until expiration while its object exists.

Single-statement visibility checks eliminate an inter-query
authorization gap but do not prevent state changes after
the statement completes.

---

## 18. Database Query Optimization

### 18.1 N+1 Query Problem

An N+1 query pattern occurs when an application retrieves
a collection and then executes an additional database
query for each element.

For a collection of N elements, this can result in
N + 1 database queries.

Voca removes several such patterns from common
data-access operations.

### 18.2 Follower Retrieval

The earlier implementation retrieved follow relationships
and individually queried each related user.

The optimized implementation joins the follow and user
tables.

```sql
SELECT u.id, u.username
FROM public."follow" AS f
INNER JOIN public."user" AS u
    ON u.id = f."followerId"
WHERE f."followingId" = $1
ORDER BY f.id ASC
LIMIT $2;
```

For 50 followers:

- Previous data-access query count: 51.
- Optimized data-access query count: 1.

Following retrieval uses the reverse relationship direction.

### 18.3 Draft Audio Retrieval

The earlier implementation checked post attachment
separately for each audio record.

The optimized implementation uses NOT EXISTS.

```sql
SELECT a.id, a."audioRef", a.length
FROM public.audio AS a
WHERE a."userId" = $1
  AND NOT EXISTS (
      SELECT 1
      FROM public.post AS p
      WHERE p."audioId" = a.id
  );
```

For 100 audio records:

- Previous data-access query count: 101.
- Optimized data-access query count: 1.

### 18.4 Batched Post Author Retrieval

The feed first retrieves the requested posts.

The application then:

1. Excludes anonymous posts from author lookup.
2. Extracts the remaining author identifiers.
3. Deduplicates the identifiers.
4. Retrieves the required authors in one database query.
5. Builds an in-memory author lookup map.
6. Serializes the public post representations.

```mermaid
flowchart TD
    A[Retrieve page of posts] --> B[Exclude pagination lookahead]
    B --> C[Select non-anonymous author IDs]
    C --> D[Deduplicate IDs]
    D --> E{Any author IDs?}
    E -->|Yes| F[Execute one batched author query]
    E -->|No| G[Skip author database query]
    F --> H[Build author lookup map]
    G --> I[Serialize posts]
    H --> I
    I --> J[Return public feed]
```

For a page containing ten attributed posts:

- Previous data-access query count: 11.
- Optimized data-access query count: 2.

An entirely anonymous page requires no author lookup query.

### 18.5 Single-Statement Visibility Checks

Public audio and comment retrieval use SQL joins to
combine resource retrieval and parent-post eligibility.

This removes the application-level gap between separately
retrieving a resource and checking its parent post.

It also reduces the relevant query count from two to one.

### 18.6 Query Count Summary

| Operation | Before | After |
| --- | ---: | ---: |
| 50 followers | 51 | 1 |
| 50 following users | 51 | 1 |
| 100 draft audios | 101 | 1 |
| 10 attributed feed posts | 11 | 2 |
| Public audio | 2 | 1 |
| Public comment | 2 | 1 |

Separate authentication and resource-existence queries
are excluded from these data-access comparisons.

---

## 19. Database Indexing and Benchmarking

### 19.1 Index Selection Strategy

Indexes were evaluated based on actual query patterns
rather than added indiscriminately.

The process included:

1. Auditing existing indexes.
2. Identifying common query patterns.
3. Creating an isolated benchmark database.
4. Generating synthetic application records.
5. Measuring baseline execution plans.
6. Evaluating candidate indexes.
7. Selecting justified permanent indexes.
8. Applying verified schema migrations.

### 19.2 Benchmark Dataset

| Table | Records |
| --- | ---: |
| User | 5,000 |
| Audio | 50,000 |
| Post | 40,000 |
| Follow | 100,000 |
| Category | 20 |
| Tag | 100 |
| PostCategory | 80,000 |
| PostTag | 120,000 |
| Comment | 100,000 |
| Total | 495,120 |

The benchmark database was isolated from the main
development and integration databases.

### 19.3 Permanent Indexes

#### Public Feed Index

```sql
CREATE INDEX post_status_visibility_createdAt_idx_fc8dc8a1
ON public.post (status, visibility, "createdAt");
```

The index supports queries filtering by publication status
and visibility while ordering by creation time.

PostgreSQL can scan the B-tree index backward to support
descending creation-time ordering.

#### Follower Retrieval Index

```sql
CREATE INDEX follow_followingId_id_idx_15ba9548
ON public."follow" ("followingId", id);
```

This index supports follower retrieval filtered by the
target user and ordered by follow relationship identifier.

The index names above correspond to the generated
migration identifiers. The actual migration uses quoted
identifiers where required.

### 19.4 Benchmark Results

Measurements were obtained using:

    EXPLAIN (ANALYZE, BUFFERS)

| Query | Baseline | Indexed | Observed Speedup |
| --- | ---: | ---: | ---: |
| Authenticated public feed | 10.744 ms | 0.436 ms | 24.6x |
| Guest public feed | 5.264 ms | 0.043 ms | 122.4x |
| Popular account followers | 7.571 ms | 0.832 ms | 9.1x |
| Category discovery | 8.383 ms | 1.131 ms | 7.4x |
| Deep feed pagination | 11.090 ms | 3.560 ms | 3.1x |

### 19.5 Index Trade-Offs

Indexes improve selected read operations but introduce:

- Additional disk usage.
- Additional write maintenance.
- Increased migration complexity.
- Potential overlap with existing indexes.

A reverse composite tag index was evaluated but was not
included in the permanent V1 schema.

The existing indexes and measured trade-offs did not
justify its inclusion in the current release.

### 19.6 Benchmark Limitations

The measurements are individual SQL execution timings.

They are not:

- Repeated-run averages.
- Percentile latency measurements.
- End-to-end HTTP measurements.
- Production throughput measurements.
- Production service-level guarantees.

The synthetic dataset contains artificial distributions
and insertion-order correlations.

Real workloads may produce different execution plans
and performance results.

---

## 20. Error Handling

### 20.1 Centralized Error Handling

The API uses a centralized Fastify error handler.

Expected client errors preserve their appropriate HTTP
status and application error information.

Unexpected server failures are logged internally while
returning sanitized error responses.

### 20.2 HTTP Status Semantics

| Status | Meaning |
| --- | --- |
| 200 | Successful operation |
| 201 | Resource created |
| 202 | Asynchronous operation accepted |
| 204 | Successful operation without response body |
| 400 | Invalid request |
| 401 | Authentication required or invalid |
| 403 | Operation not permitted |
| 404 | Resource missing or unavailable |
| 409 | State or uniqueness conflict |
| 413 | Upload exceeds permitted size |
| 422 | Media processing validation failure |
| 429 | Rate limit exceeded |
| 500 | Unexpected internal failure |
| 502 | Upstream storage operation failure |
| 503 | Required service unavailable |

Not every endpoint returns every status listed above.

### 20.3 Database Error Translation

Database constraint errors are inspected using PostgreSQL
error codes and relevant constraint identifiers.

Examples include:

- 23505: unique constraint violation.
- 23503: foreign key constraint violation.

Known application conflicts are translated into meaningful
HTTP responses instead of exposing raw database errors.

---

## 21. Operational Reliability

### 21.1 Health and Readiness

Voca exposes two operational endpoints.

| Endpoint | Responsibility |
| --- | --- |
| GET /health | Application liveness |
| GET /ready | PostgreSQL and Redis readiness |

The readiness endpoint checks database connectivity and
Redis responsiveness.

It returns a service-unavailable response when required
dependencies are not ready.

The readiness endpoint does not verify the complete health
of object storage or every background process.

### 21.2 API Graceful Shutdown

The API handles SIGINT and SIGTERM.

The shutdown sequence:

1. Initiates Fastify shutdown.
2. Closes idle connections.
3. Marks outgoing connections for closure during shutdown.
4. Waits for the server shutdown lifecycle.
5. Closes owned database and storage resources.
6. Records the resulting process exit status.

The API has a 30-second shutdown deadline.

### 21.3 Dispatcher Shutdown

The dispatcher uses an AbortController.

On shutdown:

1. The abort signal is triggered.
2. The polling loop stops after its current work.
3. The BullMQ queue connection is closed.
4. Redis connections are disconnected.
5. The PostgreSQL connection pool is closed.

An interrupted claim can subsequently be recovered using
the dispatcher claim timeout.

### 21.4 Worker Shutdown

The worker handles SIGINT and SIGTERM through an idempotent
shutdown routine.

It closes the BullMQ worker, queue and infrastructure
connections.

Graceful worker closure allows active processing to finish
under normal conditions.

The worker does not implement the same explicit 30-second
shutdown deadline as the API.

Unexpected termination is handled through durable state,
processing leases and reconciliation.

### 21.5 Logging

The application records operational events including:

- HTTP server activity.
- Application errors.
- Database connection errors.
- Dispatcher startup and shutdown.
- Claimed job counts.
- Reconciliation outcomes.
- Worker completion and failure.
- Stalled queue jobs.
- Processing lease renewal failures.

Centralized metrics, distributed tracing and alerting
are not yet implemented as a complete observability system.

---

## 22. Deployment Architecture

### 22.1 Logical Deployment

```mermaid
flowchart TD
    Client[Client] --> Entry[HTTP Entry Point]
    Entry --> API[API Process]

    API --> PG[(PostgreSQL)]
    API --> Redis[(Redis)]
    API --> Storage[(Object Storage)]

    Dispatcher[Dispatcher Process] --> PG
    Dispatcher --> Redis

    Worker[Worker Process] --> Redis
    Worker --> PG
    Worker --> Storage
```

The isolated `voca-release` Compose stack implements this topology on a local Docker host. Voca is a deployment-ready backend portfolio project. Public hosting and load-balanced operation are outside the verified deployment scope. See the [Deployment Guide](DEPLOYMENT.md).

### 22.2 Process Startup

For the Docker release, use `node scripts/init-release-db.mjs` and the [release startup commands](DEPLOYMENT.md#build-and-start-the-release-services). The commands below run the processes directly on a host and are independent of the Docker release workflow.

API development process:

    npm run dev

Production API build and startup:

    npm run build
    npm start

Dispatcher:

    npm run dispatcher:storage

Worker:

    npm run worker:storage

### 22.3 Infrastructure

The [release Compose project](../docker-compose.release.yml) puts the API, dispatcher, worker, PostgreSQL 17, and Redis 7 on `voca-release_voca-network`. It publishes only the API to `127.0.0.1:3002`. PostgreSQL and Redis use project-owned named volumes, and Redis uses append-only persistence. The API and worker reach the isolated R2 bucket across the network.

The [multi-stage build](../Dockerfile) compiles the application with development tooling, installs runtime dependencies in a clean stage, and builds a separate one-shot migration image with Prisma CLI and the checked-in artifacts. The runtime keeps Prisma Next's PostgreSQL runtime package and excludes Prisma CLI and TypeScript.

### 22.4 Scaling Considerations

The independent process architecture allows API and
background processing capacity to be considered separately.

Potential scaling approaches include:

- Multiple API instances.
- Multiple dispatcher instances using conditional claims.
- Additional worker processes.
- Database connection pool tuning.
- Managed database and Redis infrastructure.

These are architectural possibilities, not verified
production scaling capabilities.

---

## 23. Testing Strategy

### 23.1 Test Categories

Voca uses a combination of:

- Unit tests.
- Mocked route tests.
- Database integration tests.
- Queue integration tests.
- Concurrency tests.
- Runtime lifecycle tests.
- Storage service tests.
- Failure recovery tests.

### 23.2 Verification Baseline

In the final V1 verification:

| Suite | Passing Tests |
| --- | ---: |
| Application and integration tests | 433 |
| Storage service unit tests | 9 |
| Total | 442 |

All 442 automated tests passed with zero failures or skips. TypeScript checks, the production build, and both Docker image targets passed. The isolated release verified PostgreSQL and Redis persistence, successful SIGTERM shutdown of all three application processes, and in-flight HTTP request draining in a separate runtime test. The hardened Linux application image decreased from approximately 2.85 GB to 1.11 GB (61.01%) and had zero reported runtime npm audit findings. See the [verification record](DEPLOYMENT.md#verification-record).

### 23.3 Storage Reliability Verification

Storage deletion testing covers scenarios including:

- Atomic outbox creation.
- Concurrent dispatcher claims.
- Deterministic queue publication.
- Worker claim ownership.
- Processing lease renewal.
- Retryable storage failures.
- Terminal processing failures.
- Redis queue data loss.
- Interrupted worker processing.
- Reconciliation.
- Graceful process shutdown.

The isolated release verified real R2 upload, byte-identical signed playback, and deletion through PostgreSQL outbox, dispatcher, BullMQ, and worker. An independent R2 HEAD returned 404 after the test object was deleted.

Live legacy Cloudinary deletion has not been independently
verified end to end.

### 23.4 Application Integration Verification

Application integration tests cover:

- Concurrent uniqueness conflicts.
- Report state consistency.
- Follower and following queries.
- Draft audio retrieval.
- Batched post author retrieval.
- Public resource visibility enforcement.

### 23.5 Test Isolation

Database integration tests use a dedicated database.

    voca_outbox_test

A separate Redis instance is used for test queue operations.

    redis://127.0.0.1:6380

Integration tests must not target the main development
database or production infrastructure.

### 23.6 Test Limitations

Passing automated tests demonstrate the behavior covered
by the implemented test cases.

They do not establish the absence of all defects or prove
production-scale availability and throughput.

---

## 24. Database Migration Strategy

### 24.1 Schema Contract

The source schema contract is maintained in:

    src/prisma/contract.prisma

Generated contract artifacts include:

    src/prisma/contract.json
    src/prisma/contract.d.ts

Versioned migration packages and snapshots are maintained
under the migrations directory.

### 24.2 V1 Release Reference

The V1 release targets storage hash:

    de5f41466c33994708021134702584e6a65ed2f152d6687487455326fe1f44b3

The release preserves the invariant:

    voca:post-listen-absent

### 24.3 Migration Verification

The migration workflow includes:

- Verify the intended database connection.
- Inspect migration integrity.
- Preview pending migration operations.
- Back up existing data.
- Apply migrations through the supported runner.
- Verify the resulting schema.
- Verify the target release status.
- Compare application data before and after migration.

### 24.4 Phase 12 Migration

The final indexing migration is:

    20261213T0855_add_feed_and_follow_indexes

The migration adds the public feed and follower retrieval
composite indexes.

The main development database migration was verified with:

- 14 application tables preserved.
- 41 existing indexes preserved.
- Two new indexes added.
- Application data fingerprints preserved.
- Existing constraints preserved.
- Application sequences preserved.
- Strict contract verification passed.
- V1 migration status up to date.

A backup was restored into an isolated PostgreSQL 17
environment before the main migration was applied.

### 24.5 Historical Replay Limitation

Full historical migration replay has a known limitation
in an earlier audio storage migration.

A verified alternative fresh database bootstrap procedure
is documented in:

[V1 Database Guide](Voca-V1-database.md)

Migration metadata must not be manually modified to bypass
schema or invariant verification.

---

## 25. Architecture Decision Records

### ADR-001: PostgreSQL as the Authoritative Job Store

**Decision**

Persist storage deletion jobs in PostgreSQL.

**Reason**

The application record deletion and outbox creation can
be committed atomically.

**Trade-off**

Requires polling, job state management and reconciliation.

### ADR-002: BullMQ for Asynchronous Execution

**Decision**

Use BullMQ backed by Redis for background execution.

**Reason**

Provides queue delivery, retries, backoff and worker
concurrency management.

**Trade-off**

Introduces an additional infrastructure dependency and
cross-system consistency concerns.

### ADR-003: At-Least-Once Processing

**Decision**

Permit repeated execution and use idempotent remote
deletion behavior.

**Reason**

Remote object deletion cannot participate in the local
PostgreSQL transaction.

**Trade-off**

Remote deletion may execute more than once.

### ADR-004: Conditional Ownership Tokens

**Decision**

Use generated claim tokens and conditional state updates.

**Reason**

Prevent outdated dispatcher or worker claims from
overwriting newer job state.

**Trade-off**

Requires explicit claim management and recovery logic.

### ADR-005: Processing Leases

**Decision**

Use renewable database processing leases.

**Reason**

Allow interrupted processing to be detected and recovered.

**Trade-off**

Lease expiration does not guarantee that the previous
remote operation has stopped.

### ADR-006: Periodic Reconciliation

**Decision**

Compare durable PostgreSQL state with Redis queue state.

**Reason**

Recover missing queue jobs and selected inconsistent
processing states.

**Trade-off**

Recovery is periodic rather than instantaneous.

### ADR-007: Object Storage for Audio

**Decision**

Store audio content in object storage and metadata in
PostgreSQL.

**Reason**

Avoid storing large media objects in the relational
application database.

**Trade-off**

Introduces external storage lifecycle and consistency
requirements.

### ADR-008: Signed Playback URLs

**Decision**

Generate time-limited URLs for eligible audio playback.

**Reason**

Allow clients to retrieve media directly from object storage.

**Trade-off**

Previously issued URLs are not immediately revoked by
application visibility changes.

### ADR-009: Hybrid Database Access

**Decision**

Use Prisma Next alongside parameterized PostgreSQL queries.

**Reason**

Retain ORM convenience while supporting explicit SQL,
locking and query optimization.

**Trade-off**

Developers must maintain consistency across two database
access approaches.

### ADR-010: Benchmark-Driven Indexing

**Decision**

Add indexes based on measured query execution behavior.

**Reason**

Avoid unnecessary index maintenance and storage overhead.

**Trade-off**

Synthetic benchmark results may not represent future
production workloads.

### ADR-011: Modular Backend Architecture

**Decision**

Keep application domains within one modular API while
separating asynchronous background processes.

**Reason**

Reduce deployment and communication complexity during V1.

**Trade-off**

Application domains are not independently deployable
microservices.

---

## 26. Known Limitations

### 26.1 Background Processing

- Remote operations may execute more than once.
- Queue publication and database confirmation are not atomic.
- Reconciliation is periodic.
- Lease loss does not cancel an in-flight remote request.
- Dispatcher claims do not directly filter exhausted
  processing attempt counts.
- Exhausted jobs may require reconciliation to reach their
  terminal FAILED state.
- Terminal failed jobs require operational investigation.
- Failed BullMQ jobs are retained and may accumulate.
- Dispatcher and worker shutdown do not have the same
  explicit deadline as API shutdown.

### 26.2 Audio Storage

- Upload compensation is best effort.
- A crash during upload or compensation can leave an
  unreferenced remote object.
- Signed URLs remain usable until expiration while the
  object exists.
- FFprobe execution does not have an explicit application
  processing timeout.
- Live legacy Cloudinary deletion remains unverified.

### 26.3 Application Features

- Account deletion is disabled.
- Feed pagination is offset-based.
- Follower and following retrieval is capped.
- Draft retrieval is not paginated.
- Audio listen tracking is excluded from V1.
- The schema contains a likeCount field, but a complete
  like interaction feature is outside the implemented V1 scope.
- Password recovery and email verification workflows are
  not established.

### 26.4 Data Consistency

- Visibility checks cannot prevent changes occurring after
  a database statement completes.
- Moderation records are not an immutable audit ledger.
- Some multi-step application operations retain
  concurrency limitations.
- Status and role values are represented using strings
  and rely on application-level validation.

### 26.5 Infrastructure

- Production-scale load testing is not established.
- Multi-region operation is not established.
- Complete distributed observability is not established.
- Dispatcher and worker have no independent Docker health checks. API readiness covers PostgreSQL and Redis only.
- The full build and migration toolchain reported 21 npm audit findings. The hardened runtime npm audit covers installed application dependencies. It does not evaluate OS packages, deployment configuration, or future advisories.
- Production backup scheduling and disaster recovery
  procedures require deployment-specific configuration.
- Full historical migration replay has a documented
  limitation.
- Prisma Next release-candidate dependencies introduce
  dependency stability considerations.

---

## 27. Future Enhancements

Potential future improvements include:

- Cursor-based feed pagination.
- Automated orphaned object reconciliation.
- Administrative failed-job inspection and recovery tools.
- Queue retention and archival policies.
- Additional database-level state constraints.
- Structured operational metrics.
- Distributed tracing.
- Alerting for failed or delayed background work.
- Automated deployment pipelines.
- Production load and concurrency testing.
- Account deletion workflows.
- Password recovery and email verification.
- Improved media processing timeouts.
- Additional API pagination and response standardization.

These enhancements are not prerequisites for documenting
the current V1 implementation.

---

## 28. Source Code Reference

| Module | Responsibility |
| --- | --- |
| src/app.ts | Fastify application construction |
| src/server.ts | API startup and shutdown |
| src/routes/ | HTTP route handlers |
| src/data/ | Database access and business transactions |
| src/plugins/ | Authentication, rate limiting and error handling |
| src/config/ | Infrastructure configuration |
| src/services/ | Storage and media processing |
| src/prisma/contract.prisma | Source database contract |
| src/prisma/db.ts | Prisma database runtime |
| src/queues/storage-deletion.queue.ts | BullMQ queue configuration |
| src/dispatchers/storage-deletion.dispatcher.ts | Durable job dispatch |
| src/dispatchers/storage-deletion.main.ts | Dispatcher lifecycle |
| src/workers/storage-deletion.worker.ts | Storage deletion processing |
| src/workers/storage-deletion.main.ts | Worker lifecycle |
| src/reconcilers/storage-deletion.reconciler.ts | Job reconciliation |
| src/config/storage-deletion.ts | Processing configuration |
| migrations/ | Versioned database migrations |
| tests/ | Application regression and integration tests |

---

## 29. Conclusion

Voca demonstrates the implementation of a modular
audio-centric backend with relational data integrity,
privacy-aware content access and reliable asynchronous
storage deletion.

Its central engineering contribution is the integration
of transactional database operations with asynchronous
remote storage processing.

The transactional outbox, conditional job ownership,
processing leases, deterministic queue identifiers and
reconciliation mechanisms collectively address failure
scenarios that cannot be solved through a simple
synchronous CRUD implementation.

Database query optimization, benchmark-driven indexing
and automated regression testing complement the reliability
architecture.

The current implementation provides a verified V1
development baseline while documenting its remaining
operational and architectural limitations.

---

**Author:** Pritish Kumar Sharma

**Repository:** https://github.com/pritishsharma2006/Voca
