# Security Specification — PontoFácil Pernambucanas Firestore Rules

## 1. Data Invariants
1. **Strict Ownership & Verified Identity**: Only signed-in users with `request.auth.token.email_verified == true` may read or write any document, and exclusively within `/users/{userId}` where `userId == request.auth.uid`.
2. **Master Gate on Subcollections**: Every read/write on `/users/{userId}/private/{docId}`, `/users/{userId}/punches/{punchId}`, and `/users/{userId}/scheduledJobs/{jobId}` requires the parent `/users/{userId}` document to exist with `ownerUid == request.auth.uid` (and enforces `isValidId()` on every path parameter).
3. **PII Isolation**: User email, display name, and portal login ID are isolated inside `/users/{userId}/private/info` and are strictly owner-only.
4. **Immutable Ownership & Temporal Integrity**: `ownerUid` and `createdAt` cannot be modified after creation (`createdAt == request.time` on create; `updatedAt == request.time` on create/update).
5. **Strict Key & Type Constraints**: Every write uses `data.keys().hasAll(...) && data.keys().hasOnly(...)` on create and `incoming().diff(existing()).affectedKeys().hasOnly(...)` on update, rejecting unknown ghost fields, oversized strings, unbounded arrays (`workDays.size() <= 7`), and invalid enum values.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Read/Write**: `auth = null` attempting `get(/users/uid1)` -> `PERMISSION_DENIED`.
2. **Unverified Email Spoof**: `auth = { uid: 'uid1', token: { email_verified: false } }` creating `/users/uid1` -> `PERMISSION_DENIED`.
3. **Cross-User Read (PII Leak)**: `auth = { uid: 'uid2', token: { email_verified: true } }` reading `/users/uid1/private/info` -> `PERMISSION_DENIED`.
4. **Identity Spoofing on Create**: `uid1` creating `/users/uid1/punches/p1` with `ownerUid: 'uid2'` -> `PERMISSION_DENIED`.
5. **Ghost / Shadow Field Injection**: `uid1` creating `/users/uid1` with extra `isAdmin: true` -> `PERMISSION_DENIED`.
6. **ID Poisoning (1.5KB Document ID)**: `uid1` creating `/users/uid1/punches/${'a'.repeat(1500)}` -> `PERMISSION_DENIED`.
7. **Orphaned Subcollection Write**: `uid1` creating `/users/uid1/punches/p1` before parent `/users/uid1` exists -> `PERMISSION_DENIED`.
8. **Client-Spoofed Timestamp**: `uid1` creating `/users/uid1/punches/p1` with `createdAt: pastTimestamp` (`!= request.time`) -> `PERMISSION_DENIED`.
9. **Immutable Field Mutation**: `uid1` updating `/users/uid1/punches/p1` to change `ownerUid` or `createdAt` -> `PERMISSION_DENIED`.
10. **Unbounded Array Bomb**: `uid1` writing `workDays` with 500 elements to `/users/uid1` -> `PERMISSION_DENIED`.
11. **Value Poisoning on Update**: `uid1` updating `/users/uid1/scheduledJobs/j1` with `status: 'arbitrary_string'` or `label` > 60 chars -> `PERMISSION_DENIED`.
12. **Blanket List Query Scraping**: `uid2` listing `/users/uid1/punches` -> `PERMISSION_DENIED`.
