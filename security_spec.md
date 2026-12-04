# Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. A `QrDocument` at `/documents/{docId}` can only be created, updated, or deleted by an authenticated, email-verified user whose `request.auth.uid == ownerId`.
2. `docId` must be a high-entropy URL-safe identifier (`^[a-zA-Z0-9_-]{12,64}$`), and must equal `incoming().docId`.
3. `PdfChunk` documents at `/documents/{docId}/chunks/{chunkId}` can only exist when their parent `/documents/{docId}` exists (or is created in the same atomic batch) and belongs to `request.auth.uid`.
4. `ownerId` and `createdAt` are immutable on all entities after creation; `createdAt` and `updatedAt` must equal `request.time`.
5. No user can `list` another user's `/documents` (`allow list` requires `resource.data.ownerId == request.auth.uid`).
6. No user can `list` `/documents/{docId}/chunks` (`allow list: if false`).
7. Public QR scan access is strictly limited to single-document `get` by exact unguessable `docId` and chunk index, exposing zero user PII.

## 2. The "Dirty Dozen" Attack Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Document Creation**: Unauthenticated client attempts `setDoc(/documents/testdoc12345678, validPayload)`.
2. **Unverified Email Creation**: Signed-in user with `email_verified: false` attempts `setDoc(/documents/testdoc12345678, validPayload)`.
3. **Identity Spoofing**: User A sets `ownerId: "user_B"` when creating `/documents/testdoc12345678`.
4. **Shadow Field Injection**: User A includes extra `"isAdmin": true` key in `QrDocument` create.
5. **Path ID Poisoning**: User A tries to create `/documents/../../etc/passwd` or 500-char ID.
6. **Temporal Forgery**: User A supplies a backdated `createdAt` timestamp instead of `serverTimestamp()`.
7. **Owner Reassignment Update**: User A updates `ownerId` on an existing document.
8. **Type/Size Poisoning on Update**: User A updates `fileName` with a 5,000-char string or boolean.
9. **Cross-Tenant List Scraping**: User A calls `getDocs(collection(db, 'documents'))` without `where('ownerId', '==', uid)` or queries `where('ownerId', '==', 'user_B')`.
10. **Orphaned Chunk Injection**: User B writes `/documents/{docIdOwnedByA}/chunks/0` with `ownerId: "user_B"`.
11. **Oversized Chunk Exhaustion**: User A attempts to write a `PdfChunk` with `data.size() > 650000`.
12. **PII Cross-Read on Users**: User A attempts `getDoc(/users/user_B)`.
