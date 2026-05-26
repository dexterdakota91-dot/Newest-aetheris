# Security Specification - Aetheris Ventures

## 1. Data Invariants
- A `Project` must belong to a `uid` that matches the authenticated user.
- A `User` record can only be created/modified by the authenticated user with the matching `uid`.
- Sensitive operations like deleting a project must be restricted to the owner.
- Identity fields (like `uid` on both User and Project) are immutable after creation.
- Timestamps must be strictly validated.

## 2. The "Dirty Dozen" Payloads (Red Team)

### USERS Collection
1. **P1: Cross-User Creation**: Attempt to create a user profile for a different UID.
2. **P2: Email Spoofing**: Attempt to set `email` to an admin email without verification.
3. **P3: Non-Owner Read**: Attempt to read another user's private state.
4. **P4: Immortal Field Update**: Attempt to change `createdAt` on an existing user.

### PROJECTS Collection
5. **P5: Identity Spoofing**: Attempt to create a project with another user's `uid`.
6. **P6: Unauthorized List**: Attempt to list all projects without a UID filter.
7. **P7: Cross-Project Access**: User A attempts to update User B's project logs.
8. **P8: Shadow Field Injection**: Attempt to inject `isVerifiedAdmin: true` into a project metadata.
9. **P9: Resource Poisoning**: Attempt to use a 1MB string as a `projectId`.
10. **P10: Outcome Manipulation**: (Future-proof) Attempt to set revenue to a negative value or extreme float.
11. **P11: Relational Orphan**: Attempt to create a project without a matching User document (if strictly enforced).
12. **P12: Privilege Escalation**: User A attempts to overwrite User B's `isAutonomous` setting.

## 3. Test Runner Concept (Handled by ESLint & Manual Check)
The `DRAFT_firestore.rules` will be evaluated against these payloads.
