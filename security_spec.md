# Jayraj Notebook — Firestore Security Specification

## Data Invariants
1. **Strict Private Ownership**: Every page (`/users/{userId}/pages/{pageId}`) and practice session (`/users/{userId}/sessions/{sessionId}`) is readable, listable, creatable, updatable, and deletable **only** when `request.auth != null`, `request.auth.token.email_verified == true`, and `request.auth.uid == userId`.
2. **Identity Binding**: Every document stores `id == docId` and `ownerId == userId == request.auth.uid`. Identity and creation fields (`id`, `ownerId`, `createdAt`, `cloudCreatedAt`, plus `deviceId`, `startedAt`, `mode` on sessions) cannot change on update.
3. **Closed Schema & Size Caps**: Only declared fields are permitted on create and update. Every string has an explicit `.size()` cap and every ID matches `^[a-zA-Z0-9_\-]+$`.
4. **Temporal Integrity**: `cloudCreatedAt` must equal `request.time` on create (immutable thereafter), and `cloudUpdatedAt` must equal `request.time` on both create and update.
5. **Version & Duration Integrity**: Page `version` is `>= 1` and cannot decrease. Session `endedAt >= startedAt`, `durationMs >= 0 && durationMs <= 86400000`, `mode in ['typing', 'reading']`, and `pauseLimitMinutes in [1, 2, 3, 5, 10]`.

## Dirty Dozen Attack Payloads (All Must Fail with `PERMISSION_DENIED`)
1. **Unauthenticated read/write**: Request without `request.auth` on `/users/u1/pages/p1` or `/users/u1/sessions/s1`.
2. **Cross-user read**: Authenticated user `u2` calling `get` or `list` on `/users/u1/pages` or `/users/u1/sessions`.
3. **Unverified email spoof**: `request.auth.uid == 'u1'` with `email_verified: false`.
4. **Owner spoofing on create**: `u1` creating a document under `/users/u1/...` with `ownerId: 'u2'`.
5. **Shadow / ghost field injection**: `u1` adding an undeclared key `isAdmin: true` on create or update.
6. **ID mismatch poisoning**: Creating `/users/u1/sessions/s1` with body field `id: 'other'`.
7. **Oversized document ID**: Path `{pageId}` or `{sessionId}` longer than 128 characters or containing spaces/symbols.
8. **Oversized body poisoning**: Setting page `body` to a 200,000-character string (exceeds `60000`).
9. **Invalid session mode or pause limit**: Setting `mode: 'gaming'` or `pauseLimitMinutes: 99`.
10. **Negative or impossible session duration**: Setting `endedAt < startedAt` or `durationMs > 86400000`.
11. **Forged server timestamp**: Passing a client Date instead of `request.time` for `cloudUpdatedAt`.
12. **Immutable field tampering**: Changing `startedAt`, `deviceId`, `ownerId`, or rolling back page `version`.
