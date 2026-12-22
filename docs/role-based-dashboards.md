# Role-Based Access Control & Dashboard Guide

> **Audience:** contributors adding or changing a page, a dashboard feature, or a role check.
> **Scope:** the frontend's enforcement of the four Heliora roles. The backend and the Soroban
> access-control contract are the authorities; everything described here is a _client-side_ gate
> that keeps honest users on the right screens and makes tampering detectable. It is not a
> substitute for server-side authorization.

Related reading: [Frontend Architecture](./architecture.md#role-based-routing) ·
[Cryptography & Threat Model](./cryptography.md) · [API Reference](./api.md)

---

## Table of Contents

1. [The four roles](#the-four-roles)
2. [How a role is resolved](#how-a-role-is-resolved)
3. [Routing policies](#routing-policies)
4. [Feature matrix](#feature-matrix)
5. [Doctor & hospital verification workflow](#doctor--hospital-verification-workflow)
6. [Admin governance rules](#admin-governance-rules)
7. [Adding a role-gated page or feature](#adding-a-role-gated-page-or-feature)
8. [Known gaps](#known-gaps)

---

## The four roles

`UserRole` is defined in [`src/types/index.ts`](../src/types/index.ts):

```ts
export type UserRole = 'PATIENT' | 'DOCTOR' | 'HOSPITAL' | 'ADMIN';
```

| Role       | Who                                 | Home dashboard        | How the role is obtained                                                           |
| ---------- | ----------------------------------- | --------------------- | ---------------------------------------------------------------------------------- |
| `PATIENT`  | Individuals managing their own care | `/dashboard/patient`  | Default for a registered wallet; no verification step.                             |
| `DOCTOR`   | Licensed clinicians                 | `/dashboard/doctor`   | Applies with credentials; an admin approves and signs `grant_role` on-chain.       |
| `HOSPITAL` | Hospitals, clinics, labs            | `/dashboard/hospital` | Same verification queue as doctors (`VerifiableRole = 'DOCTOR' \| 'HOSPITAL'`).    |
| `ADMIN`    | Platform operators                  | `/dashboard/admin`    | Minted by an existing admin with `mint_role_token` on the access-control contract. |

The role → dashboard mapping lives in one place, `ROLE_DASHBOARD_MAP` in
[`src/hooks/useRoleRedirect.ts`](../src/hooks/useRoleRedirect.ts). A connected wallet with **no**
role is sent to `/role-not-registered`.

---

## How a role is resolved

A role reaches the UI from three sources, checked in this order by
[`ProtectedRoute`](../src/components/auth/ProtectedRoute.tsx):

1. **Session state** — `useWalletStore().role`, persisted in `localStorage` after login.
2. **Signed role token** — `useAuthStore().roleSignature`. Tokens expire after 24 hours
   (`ROLE_TOKEN_EXPIRY_MS` in [`roleTokenSigning.ts`](../src/lib/roleTokenSigning.ts)) and are
   verified against `NEXT_PUBLIC_ROLE_VERIFICATION_KEY` to detect a role edited in local storage.
3. **On-chain role** — `queryOnChainRole()` in [`sorobanRbac.ts`](../src/lib/sorobanRbac.ts)
   simulates `get_role(address)` on the contract in `NEXT_PUBLIC_ACCESS_CONTROL_CONTRACT_ID`.
   Answers are cached per address for 5 minutes; `invalidateRoleCache(address)` clears one entry
   (the verification queue does this right after a grant).

**Conflict rule:** `resolveRoleConflict(backendRole, ledgerRole)` — **the ledger wins** whenever it
returns a role; the session role is only used when the ledger has none (or the contract is not
configured).

```mermaid
flowchart TD
    A[Page wrapped in ProtectedRoute] --> B{Wallet connected?}
    B -- no --> L[/login/]
    B -- yes --> C{Role token revoked?}
    C -- yes --> T[trust level = tampered] --> L
    C -- no --> D{Signed token present?}
    D -- yes --> E{Expired?}
    E -- yes --> U[trust level = unverified] --> L
    E -- no --> F{Signature matches role?}
    F -- no --> T
    F -- yes --> V[trust level = verified] --> G
    D -- no --> G[queryOnChainRole]
    G --> H[resolveRoleConflict: ledger wins]
    H --> I{Role allowed for this page?}
    I -- yes --> R[Render children]
    I -- no --> X[/ home page /]
    G -. RPC error .-> J{Session role allowed?}
    J -- yes --> R
    J -- no --> X
```

Nothing renders until verification finishes (`ProtectedRoute` returns `null` meanwhile), so a
disallowed role never sees a flash of protected content.

---

## Routing policies

| Route                        | Guard                                                   | Allowed roles         | Redirect on failure                                |
| ---------------------------- | ------------------------------------------------------- | --------------------- | -------------------------------------------------- |
| `/`, marketing pages         | none                                                    | anyone                | —                                                  |
| `/login`                     | none; redirects **away** when a role is already known   | anyone                | → `ROLE_DASHBOARD_MAP[role]`                       |
| `/role-not-registered`       | none                                                    | wallet without a role | —                                                  |
| `/dashboard/patient/**`      | ⚠️ none today (see [Known gaps](#known-gaps))           | intended: `PATIENT`   | —                                                  |
| `/dashboard/doctor/**`       | ⚠️ none today (see [Known gaps](#known-gaps))           | intended: `DOCTOR`    | —                                                  |
| `/dashboard/hospital`        | `<ProtectedRoute requiredRole="HOSPITAL">`              | `HOSPITAL`            | no wallet / bad token → `/login`; wrong role → `/` |
| `/dashboard/admin`           | `<ProtectedRoute requiredRole="ADMIN">`                 | `ADMIN`               | no wallet / bad token → `/login`; wrong role → `/` |
| `/dashboard/settings`        | none                                                    | any signed-in user    | —                                                  |
| `/appointments`              | `<ProtectedRoute requiredRole="PATIENT">`               | `PATIENT`             | as above                                           |
| `/appointments/consultation` | `<ProtectedRoute requiredRole={['DOCTOR', 'PATIENT']}>` | `DOCTOR`, `PATIENT`   | as above                                           |

`ProtectedRoute` accepts either `requiredRole` (a role or an array of roles) or `allowedRoles`.
With neither, any connected wallet passes.

### Dashboard chrome

[`src/app/dashboard/layout.tsx`](../src/app/dashboard/layout.tsx) picks the sidebar from the URL
prefix, not from the role: `/dashboard/doctor*` → doctor nav, `/dashboard/hospital*` → hospital
nav, everything else (including `/dashboard/admin`) → patient nav. Disconnecting clears the wallet
store, auth store, delegated-proxy mode, the address-book key cache and the API session, then
returns to `/login`.

---

## Feature matrix

✅ available · 🔒 available with an extra check · — not available to the role

| Feature                                                            | Patient | Doctor | Hospital | Admin | Where                                                                    |
| ------------------------------------------------------------------ | :-----: | :----: | :------: | :---: | ------------------------------------------------------------------------ |
| View own encrypted medical records & search                        |   ✅    |   —    |    —     |   —   | `dashboard/patient`, `components/records/RecordSearch`                   |
| Grant / revoke record access, access audit timeline                |   ✅    |   —    |    —     |   —   | `components/records/AccessAuditTimeline`                                 |
| Recovery backup (Shamir shares), trusted contacts                  |   ✅    |   —    |    —     |   —   | `components/recovery`, `dashboard/patient/contacts`                      |
| Insurance claims, clinical-trial enrolment (ZK proofs)             |   ✅    |   —    |    —     |   —   | `components/patient/InsuranceClaims`, `components/trials`                |
| Book & pay for appointments                                        |   ✅    |   —    |    —     |   —   | `/appointments` (PATIENT guard)                                          |
| Join a telemedicine consultation                                   |   ✅    |   ✅   |    —     |   —   | `/appointments/consultation`                                             |
| Patient lookup (incl. federation addresses)                        |    —    |  🔒¹   |    —     |   —   | `components/doctor/PatientLookup`                                        |
| Create clinical records, offline outbox & conflict merge           |    —    |   ✅   |    —     |   —   | `components/doctor/NewRecordForm`, `records/ThreeWayMergeModal`          |
| Prescriptions with interaction / allergy override                  |    —    |  🔒²   |    —     |   —   | `services/drugInteractionService`                                        |
| Availability, schedule templates, resident supervision             |    —    |   ✅   |    —     |   —   | `components/doctor/*`                                                    |
| Staff onboarding & department permissions                          |    —    |   —    |    ✅    |   —   | `components/hospital/StaffOnboarding`, `DepartmentPermissions`           |
| Bed occupancy, ambulance coordination                              |    —    |   —    |    ✅    |   —   | `components/hospital/*`                                                  |
| Multisig transaction staging                                       |    —    |   —    |   🔒³    |   —   | `components/wallet/MultisigStaging`                                      |
| Dispute resolution, audit-trail verification, public-health export |    —    |   —    |    ✅    |   —   | `components/disputes`, `components/audit`, `hospital/PublicHealthExport` |
| User management, role distribution, system health                  |    —    |   —    |    —     |  ✅   | `dashboard/admin`, `components/admin/SystemHealthMonitor`                |
| Doctor / hospital verification queue                               |    —    |   —    |    —     |  🔒⁴  | `components/auth/RoleVerificationQueue`                                  |
| Protocol fee & oracle parameters, contract upgrades                |    —    |   —    |    —     |  🔒⁴  | `components/admin/ProtocolConsole`, `ContractUpgradeModal`               |

1. Requires an active access grant from the patient.
2. Severe allergy / contraindication conflicts require a written rationale (minimum length enforced
   by `validateOverrideReason`) **and** a risk acknowledgement before the form can submit.
3. Transactions only execute once the account's signature threshold is met.
4. Every on-chain action is signed by the connected admin wallet; see the next two sections.

---

## Doctor & hospital verification workflow

Applicants request `DOCTOR` or `HOSPITAL`. Admins review them in the **Pending Approvals** tab of
`/dashboard/admin` ([`RoleVerificationQueue`](../src/components/auth/RoleVerificationQueue.tsx),
helpers in [`src/lib/roleVerification.ts`](../src/lib/roleVerification.ts)).

```mermaid
sequenceDiagram
    autonumber
    actor Applicant
    participant API as Backend API
    actor Admin
    participant Wallet as Admin wallet
    participant ACL as Access-control contract

    Applicant->>API: Submit application + licence PDF
    Admin->>API: GET /admin/role-verifications (oldest first)
    API-->>Admin: Pending applications
    Admin->>Admin: Review credential (PDF magic-byte check),<br/>licence expiry countdown
    alt Approve
        Admin->>Wallet: Sign grant_role(admin, applicant, role)
        Wallet->>ACL: Submit transaction
        ACL-->>Admin: txHash
        Admin->>Admin: invalidateRoleCache(applicant)
        Admin->>API: POST decision {approved, grantTxHash, reviewerAddress}
    else Reject
        Admin->>Admin: Pick a standard reason code<br/>(OTHER needs ≥ 10-char note)
        Admin->>API: POST decision {rejected, reasonCode, note?, reviewerAddress}
    end
    API-->>Applicant: Notification email (template chosen by reason code)
    Note over API: Deciding an already-decided application returns 409
```

```mermaid
stateDiagram-v2
    [*] --> pending: application submitted
    pending --> signing: admin clicks Approve
    signing --> recording: grant_role confirmed (txHash kept)
    recording --> approved: decision stored
    recording --> recording: retry after API failure\n(reuses txHash, no second grant)
    pending --> rejected: reason code (+ note) stored
    approved --> [*]
    rejected --> [*]
```

Rules enforced in code:

- **Approve signs first, records second.** The confirmed `grantTxHash` is kept in component state;
  if recording the decision fails, retrying reuses it instead of signing a second grant.
- **Rejections need a standard reason.** One of the `REJECTION_REASONS` codes is mandatory;
  `OTHER` additionally needs a note of at least `MIN_OTHER_NOTE_LENGTH` (10) characters; notes are
  capped at `MAX_NOTE_LENGTH` (500).
- **The admin wallet must be connected** for both decisions; the grant cannot be submitted without
  `NEXT_PUBLIC_ACCESS_CONTROL_CONTRACT_ID`.
- Approve and reject actions are traced as `admin.role_verification.approve` / `.reject` user
  actions in Sentry.

---

## Admin governance rules

| Action                       | Rule                                                                                                                                                        | Code                                                   |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Grant `DOCTOR` / `HOSPITAL`  | Only through the verification queue; signed by the admin wallet (`grant_role`).                                                                             | `grantRoleOnChain()`                                   |
| Mint / revoke any role token | `mint_role_token(admin, account, role, expiration)` / `revoke_role_token(admin, account, role)`; also updates the local revocation registry and role cache. | `sorobanRbac.ts`                                       |
| Change the protocol fee      | Integer basis points, `0 – 10000` (0 % – 100 %).                                                                                                            | `validateProtocolFeeBps()`, `MAX_PROTOCOL_FEE_BPS`     |
| Change the dispute oracle    | Must be a 56-character Stellar address (`G…` account or `C…` contract).                                                                                     | `ProtocolConsole`                                      |
| Upgrade a contract           | Requires a successful `simulateContractUpgrade` **and** an explicit acknowledgement before `executeContractUpgrade` is enabled.                             | `ContractUpgradeModal`, `sorobanContractVersioning.ts` |
| Fee-sponsor account          | Flagged when its balance falls below `FEE_SPONSOR_LOW_BALANCE_XLM` (50 XLM).                                                                                | `platformFeeConfig.ts`                                 |

Admins do **not** get clinical-data access through their role: the admin dashboard has no
record-decryption path, and record access still requires a patient-issued grant.

---

## Adding a role-gated page or feature

1. **Wrap the page** in `ProtectedRoute` with the narrowest role list:

   ```tsx
   export default function BillingPage() {
     return (
       <ProtectedRoute requiredRole={['HOSPITAL', 'ADMIN']}>
         <BillingContent />
       </ProtectedRoute>
     );
   }
   ```

   Next.js page files may only export the page and route config, so keep content components in
   the same file un-exported or in `src/components/<domain>/`.

2. **Add navigation** to the matching array in `src/app/dashboard/layout.tsx` (only link to routes
   that exist).
3. **Gate on-chain actions** behind the connected wallet and the relevant contract-ID env var;
   call `invalidateRoleCache(address)` after any transaction that changes a role.
4. **Enforce on the server too.** Every endpoint the feature calls must authorize the caller's
   role itself; the client gate is advisory.
5. **Update this guide**: add the route to [Routing policies](#routing-policies) and the feature to
   the [Feature matrix](#feature-matrix).
6. **Test both sides**: an allowed role renders, a disallowed role is redirected. Mock
   `queryOnChainRole` from `@/lib/sorobanRbac` and `useRouter` from `next/navigation` so the
   test controls the ledger answer and can assert on `router.replace`.

---

## Known gaps

These are current behaviours worth knowing before relying on the client gate. Each is a candidate
for a follow-up issue.

- **Patient and doctor dashboards are not wrapped in `ProtectedRoute`.** Any connected wallet can
  open `/dashboard/patient` or `/dashboard/doctor`; data shown there is still limited by the API.
- **The login wallet step is simulated.** `handleWalletConnect` in `src/app/login/page.tsx` waits
  and routes by the role card the user picked rather than completing SEP-10 and reading the
  backend role; the existing-session redirect does use `ROLE_DASHBOARD_MAP`.
- **Several sidebar links point to routes that do not exist yet** (e.g.
  `/dashboard/patient/records`, `/dashboard/doctor/patients`, `/dashboard/hospital/staff`).
- **The admin dashboard uses the patient sidebar**, because the layout picks navigation by URL
  prefix and has no admin branch.
- **`NEXT_PUBLIC_ROLE_VERIFICATION_KEY` is not listed in `.env.example`.** Without it, signed role
  tokens cannot be verified.
