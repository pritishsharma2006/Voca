# Voca - API Reference

**Version:** 1.0.0\
**API style:** REST\
**Transport:** HTTP / HTTPS\
**Default response format:** JSON\
**Authentication:** JWT Bearer Token

---

## 1. Introduction

Voca is an audio-centric social networking backend designed around
audio publishing, anonymous expression, content discovery, social
interactions, and content moderation.

This document describes the HTTP API implemented in Voca V1.

It covers:

- Authentication and authorization
- User management
- Audio uploading and playback
- Audio draft management
- Post publishing and discovery
- Comments, bookmarks, follows, and reshares
- Categories and tags
- Content reporting and moderation
- Application health and readiness

For architectural details, refer to [Voca-SDD.md](Voca-SDD.md).

For database initialization and migration procedures, refer to
[Voca-V1-database.md](Voca-V1-database.md).

---

## 2. Base URL

| Environment | Base URL |
| --- | --- |
| Isolated Docker release | `http://127.0.0.1:3002` |
| Host-run development default | `http://127.0.0.1:3000` |

See the [Deployment Guide](DEPLOYMENT.md) for startup and Postman configuration.

The server host and port can be configured through environment variables.

All endpoint paths in this document are relative to the base URL.

V1 does not introduce an `/api/v1` URL prefix.

The verified Docker release binds to host loopback. Public hosting is outside the V1 deployment scope.

---

## 3. API Conventions

### 3.1 Request format

JSON requests should include:

```http
Content-Type: application/json
```

Audio uploads use:

```http
Content-Type: multipart/form-data
```

The HTTP client should generate the multipart boundary automatically.

### 3.2 Authentication header

Authenticated requests must include:

```http
Authorization: Bearer <access_token>
```

### 3.3 Resource identifiers

Resource identifiers are numeric.

Endpoints generally require identifiers to be positive safe integers.

JSON request bodies should supply identifiers as numbers rather than
numeric strings.

Example:

```json
{
  "postId": 42
}
```

### 3.4 Ownership

The authenticated user's identity is obtained from the verified JWT.

Clients must not supply a user ID to impersonate the owner of a resource.

Ownership checks are performed by the backend.

### 3.5 Response examples

All identifiers, usernames, email addresses, tokens, and URLs shown
in this document are illustrative.

Some creation endpoints return ORM-created records directly.
These responses may contain additional database-generated fields.

Explicitly projected read responses are documented separately.

### 3.6 Empty responses

Successful deletion endpoints generally return:

```http
204 No Content
```

A 204 response does not contain a JSON response body.

---

## 4. Authentication and Authorization

### 4.1 Authentication mechanism

Voca uses JSON Web Tokens.

| Property | Value |
|---|---|
| Token type | JWT |
| Signing algorithm | HS256 |
| Token validity | 24 hours |
| Minimum signing secret | 32 bytes |
| Password hashing | Argon2 |
| Token transport | Authorization header |

The application signs tokens containing:

- `userId`
- `username`

JWT issuance and expiration claims are managed by the authentication
plugin.

Tokens should be treated as credentials.

### 4.2 Access levels

| Access level | Description |
|---|---|
| Public | No authentication required |
| Optional | Guests are allowed; supplied tokens must be valid |
| Authenticated | Valid JWT required |
| Owner | Valid JWT and resource ownership required |
| Moderator | Valid JWT and database role MODERATOR required |

### 4.3 Required authentication

Missing, invalid, or expired authentication tokens are rejected with:

```http
401 Unauthorized
```

```json
{
  "error": "Unauthorized",
  "message": "Invalid or missing authentication token"
}
```

### 4.4 Optional authentication

Optional authentication behaves as follows:

- No Authorization header: continue as a guest.
- Valid Authorization header: continue as an authenticated user.
- Invalid Authorization header: return 401.

An invalid token is not silently downgraded to guest access.

### 4.5 Moderator authorization

Moderator authorization checks the authenticated user's current
database record.

The required role is:

```text
MODERATOR
```

A missing user account results in 401.

A user without moderator permissions receives:

```http
403 Forbidden
```

```json
{
  "error": "Forbidden",
  "message": "Moderator permissions required"
}
```

### 4.6 Authentication rate limits

| Endpoint | Maximum requests | Time window |
|---|---:|---|
| POST /auth/register | 5 | 15 minutes |
| POST /auth/login | 10 | 1 minute |

Rate limiting uses Redis.

Exceeding a configured limit results in HTTP 429.

If the rate-limiting dependency is unavailable, protected
authentication endpoints fail closed with HTTP 503.

V1 does not configure a global rate limit for every endpoint.

---

## 5. HTTP Status Codes

| Status | Meaning |
|---|---|
| 200 OK | Successful retrieval or update |
| 201 Created | Resource successfully created |
| 202 Accepted | Asynchronous deletion accepted |
| 204 No Content | Successful deletion |
| 400 Bad Request | Invalid request parameters or body |
| 401 Unauthorized | Missing or invalid authentication |
| 403 Forbidden | Insufficient permissions |
| 404 Not Found | Resource missing or unavailable |
| 409 Conflict | Duplicate resource or conflicting state |
| 413 Payload Too Large | Audio upload exceeds configured limit |
| 415 Unsupported Media Type | Unsupported request content type |
| 422 Unprocessable Content | Audio duration could not be determined |
| 429 Too Many Requests | Rate limit exceeded |
| 500 Internal Server Error | Unexpected application failure |
| 502 Bad Gateway | Playback URL generation failed |
| 503 Service Unavailable | Dependency unavailable or operation disabled |

Not every endpoint returns every status code listed above.

Framework-level errors may also occur before route handlers execute.

### 5.1 Error response format

A typical application error contains an `error` field:

```json
{
  "error": "Post Not Found"
}
```

Some errors contain additional explanatory information:

```json
{
  "error": "Forbidden",
  "message": "You cannot modify another user's post"
}
```

Validation and conflict responses may include additional fields.

V1 does not enforce one identical error schema across every endpoint.

### 5.2 Unexpected server errors

Unexpected errors handled by the global error handler return a
sanitized response:

```json
{
  "error": "Internal Server Error",
  "message": "An unexpected error occurred"
}
```

Internal error details are logged on the server.

Explicit route-level error responses may use different messages.

---

## 6. Endpoint Directory

### 6.1 Health and authentication

| Method | Endpoint | Access |
|---|---|---|
| GET | /health | Public |
| GET | /ready | Public |
| POST | /auth/register | Public |
| POST | /auth/login | Public |
| GET | /auth/me | Authenticated |

### 6.2 Users

| Method | Endpoint | Access |
|---|---|---|
| GET | /users/search | Public |
| GET | /users/:id | Public |
| PATCH | /users/:id | Owner |
| DELETE | /users/:id | Authenticated; disabled |
| GET | /users/:id/followers | Public |
| GET | /users/:id/following | Public |

### 6.3 Audio

| Method | Endpoint | Access |
|---|---|---|
| POST | /audio | Authenticated |
| GET | /audio/drafts | Authenticated |
| GET | /audio/:id | Public |
| DELETE | /audio/:id | Owner |

### 6.4 Posts

| Method | Endpoint | Access |
|---|---|---|
| POST | /posts | Authenticated |
| GET | /posts | Optional |
| GET | /posts/:id | Public |
| PATCH | /posts/:id | Owner |
| DELETE | /posts/:id | Owner |
| GET | /posts/:id/identity | Moderator |
| GET | /categories/:categoryId/posts | Optional |
| GET | /tags/:tagId/posts | Optional |

### 6.5 Social interactions

| Method | Endpoint | Access |
|---|---|---|
| POST | /comments | Authenticated |
| GET | /comments/:id | Public |
| PATCH | /comments/:id | Owner |
| DELETE | /comments/:id | Owner |
| POST | /bookmarks | Authenticated |
| GET | /bookmarks/:id | Owner |
| DELETE | /bookmarks/:id | Owner |
| POST | /follows | Authenticated |
| GET | /follows/:id | Owner |
| DELETE | /follows/:id | Owner |
| POST | /reshares | Authenticated |
| GET | /reshares/:id | Owner |
| DELETE | /reshares/:id | Owner |

### 6.6 Categories and tags

| Method | Endpoint | Access |
|---|---|---|
| POST | /categories | Moderator |
| GET | /categories | Public |
| GET | /categories/:id | Public |
| PATCH | /categories/:id | Moderator |
| DELETE | /categories/:id | Moderator |
| POST | /tags | Moderator |
| GET | /tags | Public |
| GET | /tags/:id | Public |
| PATCH | /tags/:id | Moderator |
| DELETE | /tags/:id | Moderator |

### 6.7 Post relationships

| Method | Endpoint | Access |
|---|---|---|
| POST | /post-categories | Post owner |
| GET | /post-categories/:postId/:categoryId | Public |
| DELETE | /post-categories/:postId/:categoryId | Post owner |
| POST | /post-tags | Post owner |
| GET | /post-tags/:postId/:tagId | Public |
| DELETE | /post-tags/:postId/:tagId | Post owner |

### 6.8 Reporting and moderation

| Method | Endpoint | Access |
|---|---|---|
| POST | /reports | Authenticated |
| GET | /reports/:id | Reporter |
| PATCH | /reports/:id | Moderator |
| DELETE | /reports/:id | Reporter |
| POST | /moderation-actions | Moderator |
| GET | /moderation-actions/:id | Moderator |
| DELETE | /moderation-actions/:id | Moderator |

---

## 7. Health and Readiness

### 7.1 GET /health

Returns the application liveness status.

Authentication: Not required.

Success: 200 OK.

```json
{
  "status": "ok"
}
```

This endpoint does not verify external dependencies.

### 7.2 GET /ready

Checks PostgreSQL and Redis availability.

Authentication: Not required.

Successful response:

```http
200 OK
```

```json
{
  "status": "ready",
  "checks": {
    "postgres": "up",
    "redis": "up"
  }
}
```

Example dependency failure:

```http
503 Service Unavailable
```

```json
{
  "status": "not_ready",
  "checks": {
    "postgres": "up",
    "redis": "down"
  }
}
```

The PostgreSQL check executes a lightweight SELECT query with a
transaction-local statement timeout.

The Redis check uses PING.

Readiness does not verify:

- R2 object storage availability
- FFprobe availability
- Storage deletion dispatcher health
- Storage deletion worker health
- Background job completion
- Full database schema compatibility

A successful readiness response is therefore not a comprehensive
end-to-end system health guarantee.

---

## 8. Authentication API

### 8.1 POST /auth/register

Registers a new user account.

Authentication: Not required.

Request:

```json
{
  "username": "audio_creator",
  "email": "creator@example.com",
  "password": "example-password-123"
}
```

Validation:

| Field | Requirements |
|---|---|
| username | 3-30 ASCII letters, numbers, or underscores |
| email | Valid supported email format, maximum 254 characters |
| password | 15-128 Unicode code points |

Usernames are trimmed.

Email addresses are trimmed and converted to lowercase.

Passwords are hashed using Argon2 before persistence.

Success: 201 Created.

```json
{
  "id": 1,
  "username": "audio_creator",
  "email": "creator@example.com",
  "verifiedStatus": false
}
```

Possible failures:

| Status | Reason |
|---|---|
| 400 | Invalid request body or field |
| 409 | Email or username already exists |
| 429 | Registration rate limit exceeded |
| 503 | Rate-limiting dependency unavailable |

Registration does not automatically return an access token.

The client should authenticate using the login endpoint.

### 8.2 POST /auth/login

Authenticates a registered user.

Authentication: Not required.

Request:

```json
{
  "email": "creator@example.com",
  "password": "example-password-123"
}
```

The email address is normalized before lookup.

The password must be non-empty and contain no more than
128 Unicode code points.

The submitted password is verified against the stored Argon2 hash.

Success: 200 OK.

```json
{
  "token": "<access_token>"
}
```

Possible failures:

| Status | Reason |
|---|---|
| 400 | Invalid request body or credential format |
| 401 | Incorrect email or password |
| 429 | Login rate limit exceeded |
| 503 | Rate-limiting dependency unavailable |

Incorrect email addresses and incorrect passwords receive the same
credential failure message.

### 8.3 GET /auth/me

Returns the verified authentication payload.

Authentication: Required.

Success: 200 OK.

Example:

```json
{
  "user": {
    "userId": 1,
    "username": "audio_creator",
    "iat": 1797148800,
    "exp": 1797235200
  }
}
```

The endpoint returns JWT claims rather than retrieving a fresh
user profile from PostgreSQL.

Consequently, the username claim may become stale after a profile update.

Possible failures:

- 401: Invalid or missing authentication token.

---

## 9. User API

### 9.1 Public user representation

Public user responses expose:

```json
{
  "id": 1,
  "username": "audio_creator"
}
```

They do not expose password hashes or email addresses.

### 9.2 GET /users/search

Searches for public users by username.

Authentication: Not required.

Example request:

```http
GET /users/search?q=audio_creator
```

The search uses exact username matching rather than substring
or fuzzy matching.

Success: 200 OK.

```json
[
  {
    "id": 1,
    "username": "audio_creator"
  }
]
```

If no user matches:

```json
[]
```

Possible failures:

- 400: Invalid search query.

### 9.3 GET /users/:id

Retrieves a public user profile.

Authentication: Not required.

Example:

```http
GET /users/1
```

Success: 200 OK.

```json
{
  "id": 1,
  "username": "audio_creator"
}
```

Possible failures:

- 400: Invalid user ID.
- 404: User not found.

### 9.4 PATCH /users/:id

Updates the authenticated user's username.

Authentication: Required.

Authorization: Account owner only.

Request:

```json
{
  "username": "updated_creator"
}
```

The username follows the registration username validation rules.

Success: 200 OK.

```json
{
  "id": 1,
  "username": "updated_creator"
}
```

Possible failures:

| Status | Reason |
|---|---|
| 400 | Invalid ID, body, or username |
| 401 | Authentication failure |
| 403 | Attempt to modify another account |
| 404 | User not found |
| 409 | Username already exists |

Email, password, and role updates are not implemented by this endpoint.

### 9.5 DELETE /users/:id

Account deletion is temporarily disabled in V1.

Authentication: Required.

Response:

```http
503 Service Unavailable
```

```json
{
  "error": "Account deletion is temporarily unavailable"
}
```

No account deletion is performed.

### 9.6 GET /users/:id/followers

Retrieves users following the specified account.

Authentication: Not required.

Success: 200 OK.

```json
[
  {
    "id": 2,
    "username": "listener_one"
  },
  {
    "id": 3,
    "username": "listener_two"
  }
]
```

The endpoint returns at most 50 public user records.

Results are ordered by follow relationship ID in ascending order.

Possible failures:

- 400: Invalid user ID.
- 404: User not found.

### 9.7 GET /users/:id/following

Retrieves users followed by the specified account.

Authentication: Not required.

Success: 200 OK.

```json
[
  {
    "id": 4,
    "username": "another_creator"
  }
]
```

The endpoint returns at most 50 public user records.

Results are ordered by follow relationship ID in ascending order.

Possible failures:

- 400: Invalid user ID.
- 404: User not found.

Neither follower endpoint exposes client-controlled pagination in V1.

---

## 10. Audio API

### 10.1 Audio lifecycle

Audio is uploaded independently of post creation.

An uploaded audio record without an associated post is considered
an audio draft.

The primary storage provider is Cloudflare R2.

Legacy Cloudinary-backed records remain supported by relevant
retrieval and deletion paths.

### 10.2 POST /audio

Uploads an audio file.

Authentication: Required.

Content type:

```text
multipart/form-data
```

Recommended multipart field:

```text
file
```

The handler retrieves the uploaded file through Fastify multipart
processing rather than requiring a particular field name.

Upload constraints:

| Property | Value |
|---|---|
| Maximum file size | 20 MiB |
| Maximum files | 1 |
| Required MIME prefix | audio/ |
| Duration unit | Seconds |
| Primary storage | Cloudflare R2 |

The backend uploads the audio to R2 and determines its duration
using FFprobe.

The MIME type check alone is not a comprehensive file security scan.

Example using curl against the Docker release:

```bash
curl -X POST http://127.0.0.1:3002/audio \
  -H "Authorization: Bearer <access_token>" \
  -F "file=@sample.mp3;type=audio/mpeg"
```

Success: 201 Created.

```json
{
  "id": 10,
  "length": 30
}
```

The returned ID can subsequently be used to create a post.

Possible failures:

| Status | Reason |
|---|---|
| 400 | Missing file, invalid upload, or unsupported audio MIME type |
| 401 | Authentication failure |
| 413 | File exceeds the upload limit |
| 422 | Invalid audio duration |
| 500 | Upload or processing failure |

If a completed storage upload is followed by a processing or database
failure, the backend attempts to remove the uploaded object.

This cleanup is best-effort and is not an atomic transaction across
PostgreSQL and R2.

### 10.3 GET /audio/drafts

Returns audio records owned by the authenticated user that are not
attached to any post.

Authentication: Required.

Success: 200 OK.

```json
[
  {
    "id": 10,
    "audioRef": null,
    "length": 30
  }
]
```

An audio record attached to an unpublished or private post is not
considered an audio draft.

New R2-backed audio records may contain a null `audioRef`.

This endpoint does not generate signed playback URLs for drafts.

Possible failures:

- 401: Authentication failure.

### 10.4 GET /audio/:id

Returns playable audio metadata associated with a published public post.

Authentication: Not required.

Example:

```http
GET /audio/10
```

For R2-backed audio, success is:

```http
200 OK
```

```json
{
  "id": 10,
  "audioRef": "<signed_playback_url>",
  "length": 30
}
```

The signed URL is generated with a validity period of 3600 seconds.

The client retrieves audio directly from the returned storage URL.

The API does not stream the audio file through this endpoint.

For legacy audio, the response currently contains the selected
legacy storage metadata:

```json
{
  "id": 11,
  "audioRef": "<legacy_playback_url>",
  "storageProvider": "cloudinary",
  "storageKey": null,
  "length": 45
}
```

The audio owner ID and Cloudinary public ID are not selected by the
public audio query.

Visibility requirements:

- Associated post must exist.
- Associated post must be published.
- Associated post must be public.

Both anonymous and named public posts can expose playable audio.

Possible failures:

| Status | Reason |
|---|---|
| 400 | Invalid audio ID |
| 404 | Audio missing or not publicly available |
| 500 | Invalid R2 storage configuration |
| 502 | Playback URL generation failure |

Previously issued signed URLs are not automatically revoked merely
because a post becomes unpublished.

### 10.5 DELETE /audio/:id

Deletes an audio record and schedules deletion of its storage object.

Authentication: Required.

Authorization: Audio owner only.

The audio must not be attached to any post.

Success:

```http
202 Accepted
```

```json
{
  "message": "Audio deletion queued"
}
```

The response indicates that the database deletion and persistent
storage deletion job have been committed.

It does not guarantee that the external storage object has already
been deleted.

Possible failures:

| Status | Reason |
|---|---|
| 400 | Invalid audio ID |
| 401 | Authentication failure |
| 403 | Audio belongs to another user |
| 404 | Audio not found |
| 409 | Audio attached to a post |
| 409 | Invalid or missing storage reference |
| 500 | Failed to queue audio deletion |

### 10.6 Asynchronous storage deletion

The deletion workflow is:

1. Validate the authenticated audio owner.
2. Start a PostgreSQL transaction.
3. Lock the audio record using SELECT FOR UPDATE.
4. Verify that no post references the audio.
5. Validate the storage reference.
6. Insert a persistent storage deletion job.
7. Delete the audio database record.
8. Commit the transaction.
9. Return HTTP 202.
10. Dispatch the persisted job to BullMQ.
11. Process storage deletion in a background worker.
12. Reconcile incomplete jobs and retry eligible failures.

The persistent PostgreSQL job is the durable record of deletion intent.

Redis and BullMQ provide background job transport and execution.

The API does not expose a public storage deletion job status endpoint.

---

## 11. Post API

### 11.1 Post state

Posts have two independent state properties.

Publication status:

```text
published
unpublished
```

Visibility:

```text
public
private
```

A post is publicly retrievable only when both conditions are satisfied:

```text
status = published
visibility = public
```

Anonymity is controlled by:

```text
isAnonymous
```

Anonymity is independent of publication status and visibility.

### 11.2 Named public post representation

```json
{
  "id": 100,
  "audioId": 10,
  "status": "published",
  "visibility": "public",
  "isAnonymous": false,
  "author": {
    "id": 1,
    "username": "audio_creator"
  }
}
```

The internal `userId` field is removed from the public post response.

If the associated public author lookup does not return a record,
the `author` field may be null.

### 11.3 Anonymous public post representation

```json
{
  "id": 101,
  "audioId": 12,
  "status": "published",
  "visibility": "public",
  "isAnonymous": true
}
```

Anonymous responses omit both the internal `userId` field and
the `author` field.

The creator relationship remains stored internally for ownership
checks and authorized moderation.

### 11.4 POST /posts

Creates a post using an existing audio record.

Authentication: Required.

Request:

```json
{
  "audioId": 10,
  "status": "published",
  "visibility": "public",
  "isAnonymous": false
}
```

| Field | Type | Requirement |
|---|---|---|
| audioId | Number | Positive safe integer |
| status | String | published or unpublished |
| visibility | String | public or private |
| isAnonymous | Boolean | Optional; defaults to false |

The audio must belong to the authenticated user.

Each audio record can be attached to at most one post.

Success: 201 Created.

The response contains the created post with the public author
representation applied.

Database-generated fields may also be present.

Possible failures:

| Status | Reason |
|---|---|
| 400 | Invalid audio ID, status, visibility, or anonymity value |
| 401 | Authentication failure |
| 403 | Audio belongs to another user |
| 404 | Audio not found |
| 409 | Audio already attached to a post |
| 500 | Post creation failure |

The database unique constraint on the audio relationship prevents
multiple posts from using the same audio record.

### 11.5 GET /posts/:id

Retrieves an individual published public post.

Authentication: Not required.

Success: 200 OK.

Returns the named or anonymous public post representation.

Possible failures:

- 400: Invalid post ID.
- 404: Post missing, private, or unpublished.

Unlike feed endpoints, this endpoint does not restrict guests
to anonymous posts.

### 11.6 GET /posts

Retrieves the public discovery feed.

Authentication: Optional.

Query parameters:

| Parameter | Default | Requirement |
|---|---:|---|
| limit | 10 | Positive safe integer |
| offset | 0 | Non-negative safe integer |

The effective limit is capped at 10.

Example:

```http
GET /posts?limit=5&offset=0
```

Guest requests return anonymous published public posts only.

Authenticated requests return both named and anonymous
published public posts.

Results are ordered by creation timestamp in descending order.

Success: 200 OK.

```json
{
  "posts": [
    {
      "id": 101,
      "audioId": 12,
      "status": "published",
      "visibility": "public",
      "isAnonymous": true
    }
  ],
  "hasMore": false
}
```

The backend retrieves one additional row to determine whether
more results exist.

`hasMore` indicates whether another page is available at the
time of the query.

Possible failures:

- 400: Invalid pagination parameters.
- 401: Invalid supplied authentication token.

### 11.7 GET /categories/:categoryId/posts

Retrieves published public posts associated with a category.

Authentication: Optional.

Example:

```http
GET /categories/3/posts?limit=10&offset=0
```

Uses the same pagination, ordering, anonymity rules, and response
format as GET /posts.

The category must exist.

Possible failures:

- 400: Invalid category ID or pagination parameters.
- 401: Invalid supplied authentication token.
- 404: Category not found.

### 11.8 GET /tags/:tagId/posts

Retrieves published public posts associated with a tag.

Authentication: Optional.

Example:

```http
GET /tags/5/posts?limit=10&offset=0
```

Uses the same pagination, ordering, anonymity rules, and response
format as GET /posts.

The tag must exist.

Possible failures:

- 400: Invalid tag ID or pagination parameters.
- 401: Invalid supplied authentication token.
- 404: Tag not found.

### 11.9 PATCH /posts/:id

Updates the publication status of an existing post.

Authentication: Required.

Authorization: Post owner only.

Request:

```json
{
  "status": "unpublished"
}
```

Allowed values:

- published
- unpublished

Success: 200 OK.

Returns the updated post representation.

Possible failures:

| Status | Reason |
|---|---|
| 400 | Invalid post ID or publication status |
| 401 | Authentication failure |
| 403 | Post belongs to another user |
| 404 | Post not found |

This endpoint does not update visibility, audio ownership,
or anonymity.

### 11.10 DELETE /posts/:id

Deletes a post owned by the authenticated user.

Authentication: Required.

Authorization: Post owner only.

Success: 204 No Content.

The backend performs related database deletions within a transaction.

Related records removed include:

- Comments
- Bookmarks
- Reshares
- Post-category relationships
- Post-tag relationships
- Reports
- Moderation actions associated with those reports

The underlying audio record is not deleted.

Once the post is removed, its audio becomes an unattached draft.

The owner may subsequently delete the audio using DELETE /audio/:id.

Possible failures:

- 400: Invalid post ID.
- 401: Authentication failure.
- 403: Post belongs to another user.
- 404: Post not found.

### 11.11 GET /posts/:id/identity

Retrieves the internal creator identity of a post.

Authentication: Required.

Authorization: Moderator only.

Success: 200 OK.

```json
{
  "postId": 101,
  "userId": 1
}
```

This endpoint can retrieve the creator relationship for anonymous
posts and does not apply public feed visibility filters.

Possible failures:

- 400: Invalid post ID.
- 401: Authentication failure or missing moderator account.
- 403: Moderator permissions required.
- 404: Post not found.

---

## 12. Comments API

### 12.1 Comment representation

Public comment reads return:

```json
{
  "id": 20,
  "content": "Great audio!",
  "userId": 2,
  "postId": 100
}
```

### 12.2 POST /comments

Creates a comment on an eligible post.

Authentication: Required.

Request:

```json
{
  "postId": 100,
  "content": "Great audio!"
}
```

Validation:

- postId must be a positive safe integer.
- content must be a non-empty string after trimming.
- Trimmed content must not exceed 2000 UTF-16 code units.

The target post must be published, public, and non-anonymous.

Success: 201 Created.

Returns the created comment record.

Possible failures:

| Status | Reason |
|---|---|
| 400 | Invalid request body, post ID, or content |
| 401 | Authentication failure |
| 403 | Comments disabled for anonymous posts |
| 404 | Post missing or unavailable |

### 12.3 GET /comments/:id

Retrieves a publicly accessible comment.

Authentication: Not required.

Success: 200 OK.

Returns the public comment representation.

The parent post must be published, public, and non-anonymous.

The parent-post visibility conditions are checked within the
same SQL statement used to retrieve the comment.

Possible failures:

- 400: Invalid comment ID.
- 404: Comment missing or not publicly available.

### 12.4 PATCH /comments/:id

Updates a comment owned by the authenticated user.

Authentication: Required.

Authorization: Comment owner only.

Request:

```json
{
  "content": "Updated comment"
}
```

The same content validation rules apply as during creation.

Success: 200 OK.

```json
{
  "id": 20,
  "content": "Updated comment",
  "userId": 2,
  "postId": 100
}
```

Possible failures:

- 400: Invalid ID, body, or content.
- 401: Authentication failure.
- 403: Comment belongs to another user.
- 404: Comment not found.

Owner updates do not reapply the public parent-post visibility filter.

### 12.5 DELETE /comments/:id

Deletes a comment.

Authentication: Required.

Authorization: Comment owner only.

Success: 204 No Content.

Possible failures:

- 400: Invalid comment ID.
- 401: Authentication failure.
- 403: Comment belongs to another user.
- 404: Comment not found.

---

## 13. Bookmarks API

### 13.1 POST /bookmarks

Bookmarks an eligible post.

Authentication: Required.

Request:

```json
{
  "postId": 100
}
```

The post must be published and public.

Anonymous posts may also be bookmarked.

Success: 201 Created.

Returns the created bookmark record.

Core fields:

```json
{
  "id": 30,
  "userId": 2,
  "postId": 100
}
```

A user cannot create duplicate bookmarks for the same post.

Possible failures:

- 400: Invalid post ID.
- 401: Authentication failure.
- 404: Post missing or unavailable.
- 409: Bookmark already exists.

### 13.2 GET /bookmarks/:id

Retrieves a bookmark.

Authentication: Required.

Authorization: Bookmark owner only.

Success: 200 OK.

```json
{
  "id": 30,
  "userId": 2,
  "postId": 100
}
```

Possible failures:

- 400: Invalid bookmark ID.
- 401: Authentication failure.
- 403: Bookmark belongs to another user.
- 404: Bookmark not found.

### 13.3 DELETE /bookmarks/:id

Removes a bookmark.

Authentication: Required.

Authorization: Bookmark owner only.

Success: 204 No Content.

Possible failures:

- 400: Invalid bookmark ID.
- 401: Authentication failure.
- 403: Bookmark belongs to another user.
- 404: Bookmark not found.

Bookmark retrieval returns relationship metadata rather than
the associated post content.

Existing bookmarks may remain when a post becomes unpublished.

---

## 14. Follows API

### 14.1 POST /follows

Creates a follow relationship.

Authentication: Required.

Request:

```json
{
  "followingId": 1
}
```

The follower ID is derived from the authenticated JWT.

Users cannot follow themselves.

Duplicate follower-following relationships are prevented by a
database unique constraint.

Success: 201 Created.

Core response fields:

```json
{
  "id": 40,
  "followerId": 2,
  "followingId": 1
}
```

Possible failures:

- 400: Invalid following ID or attempted self-follow.
- 401: Authentication failure.
- 409: Follow relationship already exists.

A nonexistent target user may result in a database constraint error.

V1 does not explicitly map every such error to HTTP 404.

### 14.2 GET /follows/:id

Retrieves a follow relationship by its relationship ID.

Authentication: Required.

Authorization: Original follower only.

Success: 200 OK.

```json
{
  "id": 40,
  "followerId": 2,
  "followingId": 1
}
```

Possible failures:

- 400: Invalid relationship ID.
- 401: Authentication failure.
- 403: Relationship belongs to another follower.
- 404: Follow relationship not found.

### 14.3 DELETE /follows/:id

Removes a follow relationship.

Authentication: Required.

Authorization: Original follower only.

Success: 204 No Content.

Possible failures:

- 400: Invalid relationship ID.
- 401: Authentication failure.
- 403: Attempt to unfollow on behalf of another user.
- 404: Follow relationship not found.

The path identifier represents the follow relationship ID,
not the target user ID.

---

## 15. Reshares API

### 15.1 POST /reshares

Creates a reshare relationship for a post.

Authentication: Required.

Request:

```json
{
  "postId": 100
}
```

The target post must be published and public.

Anonymous posts may also be reshared.

Success: 201 Created.

Core response fields:

```json
{
  "id": 50,
  "userId": 2,
  "postId": 100
}
```

Duplicate reshares by the same user for the same post are prohibited.

Possible failures:

- 400: Invalid post ID.
- 401: Authentication failure.
- 404: Post missing or unavailable.
- 409: Reshare already exists.

### 15.2 GET /reshares/:id

Retrieves a reshare relationship.

Authentication: Required.

Authorization: Reshare owner only.

Success: 200 OK.

```json
{
  "id": 50,
  "userId": 2,
  "postId": 100
}
```

Possible failures:

- 400: Invalid reshare ID.
- 401: Authentication failure.
- 403: Reshare belongs to another user.
- 404: Reshare not found.

### 15.3 DELETE /reshares/:id

Removes a reshare relationship.

Authentication: Required.

Authorization: Reshare owner only.

Success: 204 No Content.

Possible failures:

- 400: Invalid reshare ID.
- 401: Authentication failure.
- 403: Reshare belongs to another user.
- 404: Reshare not found.

Resharing creates a relationship rather than duplicating the
underlying audio object or creating a new post.

---

## 16. Categories API

### 16.1 POST /categories

Creates a category.

Authentication: Required.

Authorization: Moderator only.

Request:

```json
{
  "name": "Technology"
}
```

The name must be a non-empty string after trimming.

Success: 201 Created.

```json
{
  "id": 3,
  "name": "Technology"
}
```

Possible failures:

- 400: Invalid category name.
- 401: Authentication failure.
- 403: Moderator permissions required.

Category names are unique at the database level.

Duplicate-name database errors are not explicitly mapped to 409
by this route.

### 16.2 GET /categories

Returns all categories.

Authentication: Not required.

Success: 200 OK.

```json
[
  {
    "id": 3,
    "name": "Technology"
  },
  {
    "id": 4,
    "name": "Education"
  }
]
```

V1 does not expose pagination or an explicit ordering guarantee
for this endpoint.

### 16.3 GET /categories/:id

Retrieves a category.

Authentication: Not required.

Success: 200 OK.

```json
{
  "id": 3,
  "name": "Technology"
}
```

Possible failures:

- 400: Invalid category ID.
- 404: Category not found.

### 16.4 PATCH /categories/:id

Updates a category name.

Authentication: Required.

Authorization: Moderator only.

Request:

```json
{
  "name": "Software Engineering"
}
```

Success: 200 OK.

The route returns the result of the ORM update operation.

Clients should not assume that this result has the same structure
as the explicitly projected GET response.

Possible failures:

- 400: Invalid category ID or name.
- 401: Authentication failure.
- 403: Moderator permissions required.
- 404: Category not found, when the update reports no result.

Database constraint failures may produce server errors.

### 16.5 DELETE /categories/:id

Deletes a category.

Authentication: Required.

Authorization: Moderator only.

Success: 204 No Content.

Possible failures:

- 400: Invalid category ID.
- 401: Authentication failure.
- 403: Moderator permissions required.
- 404: Category not found.

Existing post-category relationships may prevent deletion through
database referential integrity constraints.

The route does not explicitly remove all dependent relationships.

---

## 17. Tags API

### 17.1 POST /tags

Creates a tag.

Authentication: Required.

Authorization: Moderator only.

Request:

```json
{
  "name": "backend"
}
```

The name must be a non-empty string after trimming.

Success: 201 Created.

```json
{
  "id": 5,
  "name": "backend"
}
```

Possible failures:

- 400: Invalid tag name.
- 401: Authentication failure.
- 403: Moderator permissions required.

Tag names are unique at the database level.

Duplicate-name database errors are not explicitly mapped to 409
by this route.

### 17.2 GET /tags

Returns all tags.

Authentication: Not required.

Success: 200 OK.

```json
[
  {
    "id": 5,
    "name": "backend"
  },
  {
    "id": 6,
    "name": "distributed-systems"
  }
]
```

V1 does not expose pagination or an explicit ordering guarantee.

### 17.3 GET /tags/:id

Retrieves a tag.

Authentication: Not required.

Success: 200 OK.

```json
{
  "id": 5,
  "name": "backend"
}
```

Possible failures:

- 400: Invalid tag ID.
- 404: Tag not found.

### 17.4 PATCH /tags/:id

Updates a tag name.

Authentication: Required.

Authorization: Moderator only.

Request:

```json
{
  "name": "backend-engineering"
}
```

Success: 200 OK.

The route returns the ORM update result directly.

Possible failures:

- 400: Invalid tag ID or name.
- 401: Authentication failure.
- 403: Moderator permissions required.
- 404: Tag not found, when the update reports no result.

Database constraint failures may produce server errors.

### 17.5 DELETE /tags/:id

Deletes a tag.

Authentication: Required.

Authorization: Moderator only.

Success: 204 No Content.

Possible failures:

- 400: Invalid tag ID.
- 401: Authentication failure.
- 403: Moderator permissions required.
- 404: Tag not found.

Existing post-tag relationships may prevent deletion through
database referential integrity constraints.

---

## 18. Post-Category Relationships

### 18.1 POST /post-categories

Associates a post with a category.

Authentication: Required.

Authorization: Post owner only.

Request:

```json
{
  "postId": 100,
  "categoryId": 3
}
```

Success: 201 Created.

Core response fields:

```json
{
  "postId": 100,
  "categoryId": 3
}
```

Possible failures:

- 400: Invalid post or category ID.
- 401: Authentication failure.
- 403: Post belongs to another user.
- 404: Post not found.

Duplicate relationships and invalid category references are
enforced by database constraints.

The route does not explicitly map every constraint failure
to a resource-specific HTTP error.

### 18.2 GET /post-categories/:postId/:categoryId

Retrieves a post-category relationship associated with a published public post.

Authentication: Not required.

Example:

```http
GET /post-categories/100/3
```

Success: 200 OK.

```json
{
  "postId": 100,
  "categoryId": 3
}
```

Possible failures:

- 400: Invalid post or category ID.
- 404: Relationship not found.

The associated post must be published and public.

Both named and anonymous public posts are eligible.

Private posts, unpublished posts and missing relationships
return 404 Not Found.

Authentication does not bypass this public visibility policy.

Owner-authorized relationship deletion remains available for
private and unpublished posts.

### 18.3 DELETE /post-categories/:postId/:categoryId

Removes a category relationship from a post.

Authentication: Required.

Authorization: Post owner only.

Success: 204 No Content.

Possible failures:

- 400: Invalid post or category ID.
- 401: Authentication failure.
- 403: Post belongs to another user.
- 404: Post or relationship not found.

The category itself is not deleted.

---

## 19. Post-Tag Relationships

### 19.1 POST /post-tags

Associates a post with a tag.

Authentication: Required.

Authorization: Post owner only.

Request:

```json
{
  "postId": 100,
  "tagId": 5
}
```

Success: 201 Created.

Core response fields:

```json
{
  "postId": 100,
  "tagId": 5
}
```

Possible failures:

- 400: Invalid post or tag ID.
- 401: Authentication failure.
- 403: Post belongs to another user.
- 404: Post not found.

Duplicate relationships and invalid tag references are enforced
by database constraints.

### 19.2 GET /post-tags/:postId/:tagId

Retrieves a post-tag relationship associated with a published public post.

Authentication: Not required.

Example:

```http
GET /post-tags/100/5
```

Success: 200 OK.

```json
{
  "postId": 100,
  "tagId": 5
}
```

Possible failures:

- 400: Invalid post or tag ID.
- 404: Relationship not found.

The associated post must be published and public.

Both named and anonymous public posts are eligible.

Private posts, unpublished posts and missing relationships
return 404 Not Found.

Authentication does not bypass this public visibility policy.

Owner-authorized relationship deletion remains available for
private and unpublished posts.

### 19.3 DELETE /post-tags/:postId/:tagId

Removes a tag relationship from a post.

Authentication: Required.

Authorization: Post owner only.

Success: 204 No Content.

Possible failures:

- 400: Invalid post or tag ID.
- 401: Authentication failure.
- 403: Post belongs to another user.
- 404: Post or relationship not found.

The tag itself is not deleted.

---

## 20. Reports API

### 20.1 Report representation

```json
{
  "id": 60,
  "postId": 100,
  "userId": 2,
  "reason": "Inappropriate content",
  "status": "pending"
}
```

The `userId` represents the reporter.

### 20.2 POST /reports

Creates a report against an eligible post.

Authentication: Required.

Request:

```json
{
  "postId": 100,
  "reason": "Inappropriate content"
}
```

Validation:

- postId must be a positive safe integer.
- reason must be a non-empty string after trimming.
- Trimmed reason must not exceed 1000 UTF-16 code units.

The target post must be published and public.

Both named and anonymous posts may be reported.

The initial report status is assigned by the server:

```text
pending
```

Success: 201 Created.

Returns the created report record.

Possible failures:

- 400: Invalid request body, post ID, or reason.
- 401: Authentication failure.
- 404: Post missing or unavailable.

### 20.3 GET /reports/:id

Retrieves a report.

Authentication: Required.

Authorization: Reporter only.

Success: 200 OK.

Returns the report representation.

Possible failures:

- 400: Invalid report ID.
- 401: Authentication failure.
- 403: Report belongs to another user.
- 404: Report not found.

Moderator status does not independently bypass the ownership
check on this endpoint.

### 20.4 Report status transitions

Supported statuses:

```text
pending
reviewed
resolved
```

Allowed transitions:

| Current status | Allowed next statuses |
|---|---|
| pending | reviewed, resolved |
| reviewed | resolved |
| resolved | None |

```mermaid
stateDiagram-v2
    [*] --> pending
    pending --> reviewed
    pending --> resolved
    reviewed --> resolved
    resolved --> [*]
```

Backward transitions and repeated transitions to the current
status are rejected.

### 20.5 PATCH /reports/:id

Updates the status of a report.

Authentication: Required.

Authorization: Moderator only.

Request:

```json
{
  "status": "reviewed"
}
```

Success: 200 OK.

```json
{
  "id": 60,
  "postId": 100,
  "userId": 2,
  "reason": "Inappropriate content",
  "status": "reviewed"
}
```

The report row is locked within a PostgreSQL transaction.

The transaction validates the status transition, updates the
report, and inserts a corresponding moderation action.

Example generated moderation action text:

```text
Status changed from pending to reviewed
```

The report update and moderation action insertion either commit
together or roll back together.

Possible failures:

| Status | Reason |
|---|---|
| 400 | Invalid ID, body, or status |
| 401 | Authentication failure |
| 403 | Moderator permissions required |
| 404 | Report not found |
| 409 | Invalid status transition |

Example conflict response:

```json
{
  "error": "Invalid report status transition",
  "currentStatus": "resolved"
}
```

### 20.6 DELETE /reports/:id

Withdraws a report.

Authentication: Required.

Authorization: Reporter only.

A report can be withdrawn only when:

- Its status is pending.
- No moderation action references the report.

The backend checks these conditions inside a transaction while
holding a lock on the report row.

Success: 204 No Content.

Possible failures:

- 400: Invalid report ID.
- 401: Authentication failure.
- 403: Report belongs to another user.
- 404: Report not found.
- 409: Report has already been moderated.

Example conflict:

```json
{
  "error": "Report cannot be deleted",
  "message": "Moderated reports cannot be withdrawn"
}
```

---

## 21. Moderation Actions API

### 21.1 POST /moderation-actions

Creates a moderation action associated with a report.

Authentication: Required.

Authorization: Moderator only.

Request:

```json
{
  "reportId": 60,
  "action": "Content reviewed by moderator"
}
```

Validation:

- reportId must be a positive safe integer.
- action must be a non-empty string after trimming.
- Trimmed action must not exceed 500 UTF-16 code units.

The moderator ID is obtained from the authenticated JWT.

Success: 201 Created.

Core response fields:

```json
{
  "id": 70,
  "reportId": 60,
  "moderatorId": 3,
  "action": "Content reviewed by moderator"
}
```

Creating a manual moderation action does not automatically change
the report status.

Possible failures:

- 400: Invalid report ID, request body, or action.
- 401: Authentication failure.
- 403: Moderator permissions required.
- 404: Report not found.

### 21.2 GET /moderation-actions/:id

Retrieves a moderation action.

Authentication: Required.

Authorization: Moderator only.

Success: 200 OK.

```json
{
  "id": 70,
  "reportId": 60,
  "moderatorId": 3,
  "action": "Content reviewed by moderator"
}
```

Possible failures:

- 400: Invalid moderation action ID.
- 401: Authentication failure.
- 403: Moderator permissions required.
- 404: Moderation action not found.

### 21.3 DELETE /moderation-actions/:id

Deletes a moderation action.

Authentication: Required.

Authorization: Moderator only.

Success: 204 No Content.

Possible failures:

- 400: Invalid moderation action ID.
- 401: Authentication failure.
- 403: Moderator permissions required.
- 404: Moderation action not found.

The endpoint does not revert the associated report status.

Moderation actions are not an immutable audit log in V1.

---

## 22. Privacy and Visibility Rules

### 22.1 Public resource access

| Resource | Published public named | Published public anonymous | Private or unpublished |
|---|---|---|---|
| Individual post | Allowed | Allowed | Denied |
| Guest feed | Excluded | Included | Excluded |
| Authenticated feed | Included | Included | Excluded |
| Public audio | Allowed | Allowed | Denied |
| Public comment retrieval | Allowed | Denied | Denied |
| Comment creation | Allowed | Denied | Denied |
| Bookmark creation | Allowed | Allowed | Denied |
| Reshare creation | Allowed | Allowed | Denied |
| Report creation | Allowed | Allowed | Denied |

Creation operations require authentication.

The table describes the implemented parent-post eligibility
conditions rather than every possible authorization failure.

### 22.2 Anonymous identity protection

Public anonymous post responses omit:

- Internal creator userId
- Public author object

Moderator identity retrieval is intentionally available through
a separately authorized endpoint.

Anonymity is an application-level response policy.

It does not guarantee that a speaker cannot be recognized from
their voice, audio content, or other external information.

### 22.3 Ownership boundaries

Ownership restrictions apply to:

- User profile updates
- Audio deletion
- Post updates and deletion
- Comment updates and deletion
- Bookmark retrieval and deletion
- Follow relationship retrieval and deletion
- Reshare retrieval and deletion
- Report retrieval and withdrawal
- Post-category relationship modification
- Post-tag relationship modification

### 22.4 Relationship metadata privacy

Public post-category and post-tag relationship retrieval
enforces parent-post publication and visibility restrictions
within a single parameterized SQL statement.

Only relationships belonging to published public posts
are publicly accessible.

Restricted or nonexistent relationships return 404 Not Found.

Owner-authorized deletion is handled separately and remains
available for private and unpublished posts.

### 22.5 Signed URL limitations

Signed playback URLs grant temporary access to storage objects.

Changing post publication status prevents new public API retrieval
when the post is no longer eligible.

However, an already-issued URL may remain usable until expiration
or until the underlying storage object becomes unavailable.

---

## 23. Pagination and Query Behavior

### 23.1 Feed pagination

Feed endpoints use offset-based pagination.

```http
GET /posts?limit=10&offset=0
GET /posts?limit=10&offset=10
GET /posts?limit=10&offset=20
```

The response contains:

```json
{
  "posts": [],
  "hasMore": false
}
```

Clients should use `hasMore` to decide whether to request
another page.

### 23.2 Feed ordering

Posts are ordered by creation timestamp in descending order.

V1 does not provide a secondary unique ordering key for posts
with identical creation timestamps.

Concurrent insertions and deletions can cause offset pagination
to skip or repeat records between requests.

### 23.3 Author batching

Feed responses retrieve public author information in batches.

The backend:

1. Retrieves the requested post page.
2. Excludes anonymous posts from author lookup.
3. Deduplicates author identifiers.
4. Retrieves public author fields in a batched query.
5. Associates the results with their corresponding posts.
6. Removes internal creator IDs from public responses.

This avoids issuing an individual author query for every
non-anonymous post.

### 23.4 Other query limits

| Endpoint | Behavior |
|---|---|
| GET /posts | Maximum 10 posts |
| GET /categories/:categoryId/posts | Maximum 10 posts |
| GET /tags/:tagId/posts | Maximum 10 posts |
| GET /users/:id/followers | Maximum 50 users |
| GET /users/:id/following | Maximum 50 users |
| GET /audio/drafts | No exposed pagination |
| GET /categories | No exposed pagination |
| GET /tags | No exposed pagination |

---

## 24. Example Client Workflows

### 24.1 Register and authenticate

```text
POST /auth/register
        |
        v
POST /auth/login
        |
        v
Store access token securely
        |
        v
GET /auth/me
```

### 24.2 Upload and publish audio

```mermaid
sequenceDiagram
    participant C as Client
    participant A as Voca API
    participant R as R2
    participant P as PostgreSQL

    C->>A: POST /audio
    A->>R: Upload audio
    A->>A: Determine audio duration
    A->>P: Create audio record
    A-->>C: 201 audio ID and length

    C->>A: POST /posts
    A->>P: Validate ownership and create post
    A-->>C: 201 created post
```

The upload and duration processing operations may run concurrently.

### 24.3 Discover and play audio

```text
GET /posts
    |
    v
Select a post
    |
    v
GET /audio/:audioId
    |
    v
Receive playback URL
    |
    v
Retrieve audio from object storage
```

### 24.4 Delete a published audio resource

An audio record attached to a post cannot be deleted directly.

The client should:

1. Delete the post using DELETE /posts/:id.
2. Confirm the successful 204 response.
3. Delete the audio using DELETE /audio/:id.
4. Receive HTTP 202.
5. Allow the background deletion workflow to process the storage object.

```mermaid
sequenceDiagram
    participant C as Client
    participant A as Voca API
    participant P as PostgreSQL
    participant D as Dispatcher
    participant Q as BullMQ
    participant W as Worker
    participant S as Object Storage

    C->>A: DELETE /posts/:id
    A->>P: Delete post and dependent records
    A-->>C: 204 No Content

    C->>A: DELETE /audio/:id
    A->>P: Insert deletion job and delete audio atomically
    A-->>C: 202 Accepted

    D->>P: Retrieve eligible deletion job
    D->>Q: Dispatch job
    Q->>W: Deliver job
    W->>S: Delete storage object
    W->>P: Record processing outcome
```

The diagram illustrates the normal successful workflow.
Retries, lease renewal, reconciliation, and failure handling
are omitted for readability.

### 24.5 Report and moderate a post

```text
User reports published public post
        |
        v
POST /reports
        |
        v
Report created with pending status
        |
        v
Moderator updates report status
        |
        v
PATCH /reports/:id
        |
        v
Status update and moderation action committed atomically
```

---

## 25. Data Integrity and Concurrency

### 25.1 Unique relationships

Database constraints prevent duplicate:

- User email addresses
- Usernames
- Category names
- Tag names
- Post audio associations
- User-post bookmarks
- User-post reshares
- Follower-following relationships
- Post-category relationships
- Post-tag relationships

Several API handlers translate expected unique constraint
violations into HTTP 409.

Not every database constraint violation has a dedicated HTTP mapping.

### 25.2 Transactional operations

Important transactional operations include:

- Audio database deletion and persistent deletion job creation
- Report status updates and moderation action creation
- Report withdrawal validation and deletion
- Post deletion and dependent record cleanup

### 25.3 Row-level locking

Audio deletion and report state operations use PostgreSQL
row-level locks to coordinate concurrent operations.

These locks protect the relevant database transactions.

They do not create a distributed transaction across PostgreSQL,
Redis, and external object storage.

### 25.4 Background job semantics

Storage deletion uses a persistent PostgreSQL job record,
BullMQ delivery, and background workers.

The design accommodates retries and possible repeated processing.

It does not claim exactly-once external storage execution.

---

## 26. Security Considerations

Clients and operators should:

- Use HTTPS in production.
- Keep JWT signing secrets outside version control.
- Avoid logging access tokens.
- Avoid exposing storage credentials.
- Treat signed playback URLs as temporary access credentials.
- Avoid sending password hashes or credentials in public responses.
- Restrict moderator account assignment.
- Configure infrastructure-level abuse protection.
- Monitor failed authentication attempts.
- Monitor storage deletion failures.
- Restrict access to PostgreSQL and Redis.
- Maintain database backups.

The API's existing authentication rate limits do not replace
production-wide request throttling and abuse prevention.

---

## 27. Known V1 Limitations

### 27.1 Account management

Account deletion is disabled.

Password reset, email verification workflows, refresh tokens,
and dedicated token revocation endpoints are not implemented
in the documented V1 routes.

### 27.2 Audio drafts

Draft audio listing does not provide pagination.

R2-backed draft audio does not receive a signed playback URL
through the draft listing endpoint.

### 27.3 Audio updates

No PATCH /audio/:id endpoint is registered in V1.

### 27.4 Feed pagination

Feed pagination is offset-based.

Cursor-based pagination is not implemented.

### 27.5 Social resource listings

V1 does not expose general collection-list endpoints for:

- Comments
- Bookmarks
- Reshares
- Reports
- Moderation actions

Follower and following lists are limited to 50 records.

### 27.6 Post updates

The post update endpoint supports publication status changes only.

Visibility and anonymity cannot be changed through that endpoint.

### 27.7 Private post retrieval

The public post retrieval endpoint does not provide an owner-only
exception for private or unpublished posts.

A dedicated private post listing or retrieval API is not implemented.

### 27.8 Restricted relationship retrieval

The public relationship lookup endpoints do not provide
an owner-only exception for private or unpublished posts.

Owners can remove these relationships through the
authenticated deletion endpoints.

### 27.9 Error consistency

Some routes validate request objects explicitly while others
destructure request bodies directly.

Malformed request bodies may therefore produce inconsistent
error responses.

Some database constraint violations are handled by the global
server error handler instead of dedicated resource-specific errors.

### 27.10 Legacy audio responses

Legacy audio retrieval exposes a different response shape from
R2-backed audio retrieval.

### 27.11 Storage consistency

Audio upload cleanup is best-effort.

A process failure or failed cleanup operation may leave an
unreferenced storage object.

### 27.12 Moderation history

Moderation actions are not immutable.

Post deletion removes associated reports and moderation actions.

Authorized moderators can also delete moderation action records.

### 27.13 Readiness coverage

Readiness checks PostgreSQL and Redis.

It does not independently verify storage availability, media
processing, dispatcher health, or worker health.

### 27.14 Unimplemented features

The documented V1 API does not expose:

- Like operations
- Post listening history
- Notifications
- Direct messaging
- A personalized following feed
- Public background job status retrieval

These features are outside the implemented V1 API contract.

---

## 28. API Verification

V1 verification recorded 433 passing application and integration tests and 9 passing storage unit tests, with zero failures or skips. Programmatic release checks also verified real R2 upload, playback and asynchronous deletion. Postman is useful for focused API exploration and demonstrations.

Recommended verification areas:

- Registration and login validation
- JWT authentication
- Ownership enforcement
- Moderator authorization
- Anonymous identity protection
- Public resource visibility
- Audio upload and playback
- Audio draft retrieval
- Duplicate relationship prevention
- Transactional storage deletion
- Report status transitions
- Report withdrawal restrictions
- Feed pagination
- Health and readiness behavior
- Dependency failure handling

The root test suite can be executed with:

```bash
npx tsx --test --test-concurrency=1 tests/*.test.mjs
```

Storage service unit tests can be executed with:

```bash
npm test
```

Type checking:

```bash
npx tsc --noEmit
```

Application build:

```bash
npm run build
```

Database integration tests must use the designated isolated test
database and test infrastructure.

Keep integration tests on the dedicated test database and Redis instance, separate from the Docker release, primary development, and any production database.

---

## 29. Related Documentation

- [Project README](../README.md)
- [Deployment Guide](DEPLOYMENT.md)
- [Postman Collection Guide](../postman/README.md)
- [Software Design Document](Voca-SDD.md)
- [Database Initialization and Migration Guide](Voca-V1-database.md)

---

## 30. Document Maintenance

This API reference describes the implemented Voca V1 backend.

Whenever an endpoint, authentication rule, request format,
response projection, database constraint, or privacy policy changes,
the corresponding API documentation and Postman requests should
be reviewed.

The application implementation remains the authoritative source
of runtime behavior.

Future API changes should preserve compatibility where practical
or be introduced through an explicitly versioned contract.
