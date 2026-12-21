# Stellar Drips Wave Onboarding Manual

This guide walks open-source contributors through participating in **Stellar Wave** bounties on **Heliora** via [Drips Wave](https://www.drips.network/wave/stellar) — from connecting your GitHub account to linking pull requests cleanly and preparing for rewards.

> **New to Heliora?** Complete the local setup in [`CONTRIBUTING.md`](../CONTRIBUTING.md) first (Node.js, Freighter wallet, Stellar Testnet funding, and `.env.local`).

---

## Table of Contents

1. [How Stellar Drips Wave Works](#how-stellar-drips-wave-works)
2. [Onboarding Checklist](#onboarding-checklist)
3. [Finding & Selecting an Issue](#finding--selecting-an-issue)
4. [Linking Your PR to a Bounty Issue](#linking-your-pr-to-a-bounty-issue)
5. [Conventional Commits & Branch Rules](#conventional-commits--branch-rules)
6. [Pre-Submission Quality & CI Checklist](#pre-submission-quality--ci-checklist)
7. [After Merge: Points, Review & Payouts](#after-merge-points-review--payouts)
8. [Common Mistakes to Avoid](#common-mistakes-to-avoid)
9. [Helpful Links](#helpful-links)

---

## How Stellar Drips Wave Works

**Drips Wave** runs recurring, time-bound open-source contribution cycles funded by ecosystem programs (such as the Stellar Wave pool).

1. Maintainers tag eligible issues in this repository with the **`Stellar Wave`** label.
2. Contributors connect their GitHub account on [Drips Wave (Stellar)](https://www.drips.network/wave/stellar), pick an open issue, and submit a focused Pull Request (PR).
3. Merged PRs earn points based on task complexity before the cycle deadline.
4. At the end of the cycle, the USDC reward pool is distributed proportionally among qualifying contributors (standard compliance/KYC checks may be required before withdrawal on Drips).

---

## Onboarding Checklist

Complete these steps **before** starting work on a tagged issue:

- [ ] **Create or sign in to your Drips Wave account** at [drips.network/wave/stellar](https://www.drips.network/wave/stellar) and connect your GitHub account.
- [ ] **Install Freighter (now Varial Wallet)** from [freighter.app](https://www.freighter.app/) (redirects to [varialwallet.com](https://varialwallet.com)) and switch it to **Testnet** for local testing.
- [ ] **Fund your Testnet wallet** with test XLM using the [Stellar Laboratory Friendbot](https://laboratory.stellar.org/#account-creator?network=test) (never use real mainnet funds for development).
- [ ] **Fork and clone** `CareConstellation/Heliora`, configure the `upstream` remote, and verify `npm ci` + `npm run dev` work locally (see [`CONTRIBUTING.md`](../CONTRIBUTING.md#local-development-setup)).
- [ ] **Review existing documentation** relevant to your task (`README.md`, `CONTRIBUTING.md`, and `docs/`).

---

## Finding & Selecting an Issue

1. Open the [Heliora Issues filtered by `Stellar Wave`](https://github.com/CareConstellation/Heliora/issues?q=is%3Aopen+is%3Aissue+label%3A%22Stellar+Wave%22).
2. Confirm the issue is:
   - **Open** and **unassigned** (no one else is already assigned).
   - **Free of competing open PRs** referencing the same issue number.
   - **Clear on Acceptance Criteria (AC)** and target files.
3. Optional but recommended: leave a concise comment stating your plan and the files you expect to touch if the issue scope has ambiguity. Do not open duplicate placeholder claims.

---

## Linking Your PR to a Bounty Issue

Proper issue linking ensures GitHub automatically closes the issue on merge **and** Drips Wave accurately attributes the PR to the bounty:

1. **Include a GitHub closing keyword** on its own line in the **PR description** (and optionally in the commit body):

   ```markdown
   ## Related Issue

   Closes #<issue-number>
   ```

   Accepted keywords include `Closes #<n>`, `Fixes #<n>`, and `Resolves #<n>`. Always use the **exact** issue number from the repository URL (for example, `Closes #424`).

2. **Target the `main` branch** of `CareConstellation/Heliora` from a dedicated branch on your fork — never submit directly from `main`.
3. **Keep one logical change per PR.** Do not bundle unrelated refactors, formatting sweeps, or edits to other issues inside a bounty PR.
4. **Verify the link in GitHub's sidebar.** After opening the PR, check the **Development** section on the right side of the PR page to confirm the target issue appears under linked issues.
5. **Confirm Drips Wave visibility.** Check your connected dashboard on [drips.network/wave/stellar](https://www.drips.network/wave/stellar) to make sure the repository/issue/PR shows cleanly during the active cycle.

---

## Conventional Commits & Branch Rules

Follow the branch naming and commit format defined in [`CONTRIBUTING.md`](../CONTRIBUTING.md):

| Item | Format | Example |
| --- | --- | --- |
| **Branch name** | `<type>/<issue-number>-short-kebab-desc` | `docs/424-contributor-guide-stellar-drips` |
| **Commit subject** | `type(scope): concise present-tense summary` | `docs(contributing): add Stellar Drips onboarding manual` |
| **PR title** | Same as commit subject | `docs(contributing): add Stellar Drips onboarding manual` |

---

## Pre-Submission Quality & CI Checklist

Heliora's CI workflow (`.github/workflows/ci.yml`) runs on **Node.js 20**. Before pushing your PR, run the checks that apply to your changes:

- **For code changes:**
  ```bash
  npm run lint
  npm run format:check
  npm test -- --ci --forceExit
  npm run build
  node scripts/check-sri.mjs
  ```
- **For documentation changes:**
  - Verify every relative file link points to an existing file in the repository.
  - Verify external URLs resolve cleanly with no typos or broken redirects.
  - Check markdown formatting and make sure code snippets match actual `package.json` scripts and `.env.example` variable names.
- **Security hygiene:**
  - Never commit `.env.local`, `.env`, private keys, mnemonics (`*.pem`), or personal tokens.
  - Always use **Testnet** endpoints and test XLM when testing wallet flows.

---

## After Merge: Points, Review & Payouts

1. **Address review feedback promptly.** Maintainers may request wording updates, extra tests, or conflict rebases before merging.
2. **Wait for merge before the wave deadline.** Unmerged PRs do not qualify for points in the closing cycle.
3. **Track points on Drips.** After your PR is merged, verify that the issue closes automatically and points appear in your [Drips Wave](https://www.drips.network/wave/stellar) dashboard.
4. **Complete payout verification.** If prompted by Drips at withdrawal time, complete any required identity/compliance verification to claim USDC on Stellar.

---

## Common Mistakes to Avoid

- **Missing `Closes #<issue-number>`** in the PR body (breaks automatic issue linking and bounty attribution).
- **Submitting from `main`** instead of a feature/docs branch on your fork.
- **Forgetting to rebase** on `upstream/main` after upstream changes, causing merge conflicts.
- **Claiming an issue with an active open PR** or bundling multiple unrelated issues into one PR.
- **Leaving broken links or outdated scripts** in documentation PRs.
- **Using mainnet XLM** or committing `.env.local` / secrets while testing Freighter locally.

---

## Helpful Links

- **Drips Wave (Stellar):** [https://www.drips.network/wave/stellar](https://www.drips.network/wave/stellar)
- **Heliora `Stellar Wave` Issues:** [https://github.com/CareConstellation/Heliora/issues?q=is%3Aopen+is%3Aissue+label%3A%22Stellar+Wave%22](https://github.com/CareConstellation/Heliora/issues?q=is%3Aopen+is%3Aissue+label%3A%22Stellar+Wave%22)
- **Contributor Guide:** [`CONTRIBUTING.md`](../CONTRIBUTING.md)
- **Security Policy:** [`SECURITY.md`](../SECURITY.md)
- **Freighter / Varial Wallet:** [https://varialwallet.com](https://varialwallet.com) (formerly [freighter.app](https://www.freighter.app/))
- **Stellar Laboratory (Testnet Friendbot):** [https://laboratory.stellar.org/#account-creator?network=test](https://laboratory.stellar.org/#account-creator?network=test)
- **Stellar Horizon Docs:** [https://developers.stellar.org/docs/data/horizon](https://developers.stellar.org/docs/data/horizon)
- **Conventional Commits Specification:** [https://www.conventionalcommits.org/](https://www.conventionalcommits.org/)
