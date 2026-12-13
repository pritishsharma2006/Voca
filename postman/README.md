# Voca — Postman Collection

This directory contains the portable Postman collection and
local environment template for the Voca V1 backend.

## Files

| File | Purpose |
|---|---|
| Voca-V1.postman_collection.json | API request collection |
| Voca-Local.postman_environment.json | Local environment template |
| README.md | Configuration and usage instructions |

## Import

1. Open Postman.
2. Select Import.
3. Import Voca-V1.postman_collection.json.
4. Import Voca-Local.postman_environment.json.
5. Select the Voca - Local Template environment.

## Prerequisites

The Voca API must be running with its required dependencies.

Refer to:

- [Project README](../README.md)
- [Deployment Guide](../docs/DEPLOYMENT.md)
- [API Reference](../docs/Voca-API.md)
- [Software Design Document](../docs/Voca-SDD.md)
- [Database Guide](../docs/Voca-V1-database.md)

| Environment | `baseUrl` |
| --- | --- |
| Isolated Docker release | `http://127.0.0.1:3002` |
| Host-run development default | `http://127.0.0.1:3000` |

For a release demo, duplicate the imported local template and set the duplicate's `baseUrl` to port 3002. Keep the committed template on port 3000. Use demo-only test accounts and confirm Liveness and Readiness before starting requests.

## Environment Configuration

Configure the following variables locally:

| Variable | Purpose |
|---|---|
| baseUrl | API server address |
| username | Test account username |
| updatedUsername | Replacement username |
| email | Test account email |
| password | Test account password |
| accessToken | Regular user JWT |
| moderatorEmail | Moderator account email |
| moderatorPassword | Moderator account password |
| moderatorToken | Moderator JWT |
| targetUserId | Existing user to follow |
| allowDeletion | Explicit deletion permission |

Passwords must satisfy the API validation requirements.

The moderator account must already exist and possess the
appropriate database role.

The collection does not provide an endpoint for granting
moderator privileges.

## Authentication

Execute Register User if a test account does not already exist.

Execute Login User to authenticate.

The login response script automatically extracts the token
into the accessToken environment variable.

Execute Login Moderator separately when moderator-only
operations are required.

Moderator authentication stores the returned token in
moderatorToken.

Tokens are not included in the committed environment template.

## Collection Organization

The collection is organized into fifteen resource folders:

1. Health and Readiness
2. Authentication
3. Users
4. Audio
5. Posts
6. Comments
7. Bookmarks
8. Follows
9. Reshares
10. Categories
11. Tags
12. Post Categories
13. Post Tags
14. Reports
15. Moderation Actions

## Automatic Resource Tracking

Successful creation requests capture relevant resource IDs
from their response bodies.

Examples include:

- userId
- audioId
- postId
- anonymousPostId
- commentId
- bookmarkId
- followId
- reshareId
- categoryId
- tagId
- reportId
- moderationActionId

Subsequent requests reuse these environment variables.

Some workflows require manually selecting an existing resource
or configuring an additional resource ID.

## Recommended Initial Workflow

1. Execute Liveness.
2. Execute Readiness.
3. Configure local test account credentials.
4. Register a user if necessary.
5. Execute Login User.
6. Execute Current User.
7. Upload an audio file.
8. Create a named public post.
9. Retrieve the post.
10. Retrieve its public audio.
11. Execute guest and authenticated feed requests.
12. Test comments, bookmarks, and reshares individually.

If using an existing account, configure userId manually
from the authenticated identity response.

## Audio Upload

Open the Upload Audio request.

Select a local audio file in the multipart form-data body.

No machine-specific file path is included in the collection.

The maximum supported upload size is 20 MiB.

A successful upload captures audioId.

## Anonymous Posts

Anonymous posts require a separate unattached audio record.

Before uploading another audio file, preserve the existing
audioId if it is still needed for subsequent requests.

The Upload Audio request overwrites audioId after a successful
upload.

Upload another audio file and copy the newly captured audioId
into anonymousAudioId.

Restore the original audioId if needed.

Execute Create Anonymous Post.

The returned post identifier is stored in anonymousPostId.

Guest feed requests should exclude named posts.

Authenticated feed requests may include both named and
anonymous public posts.

## Moderator Operations

Moderator-only requests use moderatorToken.

These operations include:

- Category management
- Tag management
- Report status transitions
- Moderation action management
- Anonymous post identity retrieval

Report transitions must follow the implemented state machine:

```text
pending -> reviewed -> resolved
pending -> resolved
```

Resolved reports cannot transition to another status.

## Deletion Safety

DELETE requests are disabled by default through the
allowDeletion environment variable.

To intentionally execute a deletion:

1. Verify the selected environment.
2. Verify the resource identifier.
3. Set allowDeletion to true locally.
4. Execute the intended DELETE request individually.
5. Set allowDeletion back to false.

This client-side safeguard requires a Postman runtime
supporting pm.execution.skipRequest().

It is not a substitute for server-side authorization.

Do not enable deletion against production resources.

Audio attached to a post must be detached through post
deletion before audio deletion can succeed.

Audio deletion returns HTTP 202 because external storage
cleanup is performed asynchronously. To confirm remote deletion, check the outbox completion and the exact test object using the [deployment operations guide](../docs/DEPLOYMENT.md#inspect-storage-deletion-safely).

## Response Assertions

Requests include expected HTTP status assertions.

Selected creation and authentication requests also verify
the presence of the response field used for variable capture.

Assertions represent the expected successful workflow unless
the request explicitly documents another outcome.

Existing resource state, invalid credentials, duplicate
relationships, or missing dependencies may produce other
documented HTTP responses.

## Execution Model

This collection is an interactive API reference.

It is not a sequential end-to-end regression suite.

Do not run the entire collection indiscriminately.

Some requests require different resource states.

For example, a report that has already been moderated cannot
be withdrawn successfully.

Use the automated application test suite for comprehensive
regression verification.

## Credential Safety

Never commit populated environment exports.

Keep passwords, JWTs, storage credentials, and other secrets
outside version control.

Mark sensitive environment variables as secret in Postman.

Secret masking alone does not guarantee that exported
environment files exclude credential values.

Before exporting or committing an environment template,
verify that every credential value is empty.

The repository ignores local Postman workspace resources.

For local environment exports, use filenames ending with:

```text
.local.postman_environment.json
```

## Maintenance

Update the collection whenever an API endpoint, authentication
requirement, request body, response contract, or expected
status code changes.

The application implementation remains the authoritative
source of API behavior.
