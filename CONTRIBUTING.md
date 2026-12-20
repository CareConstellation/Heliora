# Contributing to Heliora

Thank you for your interest in contributing! This guide will help you get your local environment running, understand our workflow, and submit high-quality pull requests.

---

## Table of Contents

1. [Prerequisites](#prerequisites)
2. [Local Development Setup](#local-development-setup)
3. [Branch Naming Convention](#branch-naming-convention)
4. [Commit Message Format](#commit-message-format)
5. [Pull Request Process](#pull-request-process)
6. [Stellar Drips Wave Bounties](#stellar-drips-wave-bounties)
7. [Code Style](#code-style)
8. [Testing Expectations](#testing-expectations)
9. [Documentation & Link Validation](#documentation--link-validation)
10. [Issue Reporting](#issue-reporting)
11. [Contact & Maintainer](#contact--maintainer)

---

## Prerequisites

Before you begin, make sure you have the following installed and configured:

| Requirement | Version / Notes |
| --- | --- |
| **Node.js** | v20 LTS recommended (matches CI in `.github/workflows/ci.yml`); v18+ supported |
| **npm** | v9 or later (bundled with Node.js) |
| **Git** | Any recent version |
| **Freighter (now Varial) browser extension** | Install from [freighter.app](https://www.freighter.app/) (redirects to [varialwallet.com](https://varialwallet.com)) — required to sign Stellar transactions in the browser |

### Stellar Testnet Account

You need a funded testnet account to interact with the app locally:

1. Open Freighter and click the network selector, then switch to **Testnet**.
2. Copy your Stellar public key (starts with `G`).
3. Visit the [Stellar Testnet Faucet (Friendbot)](https://laboratory.stellar.org/#account-creator?network=test), paste your public key, and request test XLM.
4. Confirm your Testnet XLM balance appears in Freighter.
5. Your account is now ready for local development — **no real funds are involved**.

---

## Local Development Setup

```bash
# 1. Fork https://github.com/CareConstellation/Heliora on GitHub,
#    then clone YOUR fork and add the upstream remote
git clone https://github.com/<your-username>/Heliora.git
cd Heliora
git remote add upstream https://github.com/CareConstellation/Heliora.git

# 2. Install dependencies (use `npm ci` to match CI cleanly)
npm ci

# 3. Set up environment variables
cp .env.example .env.local
# Open .env.local and fill in the required values (see .env.example for guidance)

# 4. Start the development server
npm run dev
```

The app will be available at `http://localhost:3000`.

### Minimum Local `.env.local` Values

| Variable | Local Testnet Value | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | `http://localhost:3000/api/v1` | Backend REST API base URL (required at build time) |
| `NEXT_PUBLIC_STELLAR_NETWORK` | `testnet` | Keep set to `testnet` during development |
| `NEXT_PUBLIC_HORIZON_URL` | `https://horizon-testnet.stellar.org` | Stellar Foundation Testnet Horizon endpoint |

See [`.env.example`](./.env.example) and [`README.md`](./README.md#environment-variables) for optional Soroban, SEP-10, SEP-38, MediaPipe, and Sentry settings.

> **Security Note:** Never commit `.env.local`, `.env`, `*.pem`, or any private key / recovery phrase. All sensitive files are listed in `.gitignore`.

---

## Branch Naming Convention

Always branch off from `main`. Use the following prefixes:

| Prefix | When to use |
| --- | --- |
| `feat/` | New feature or enhancement |
| `fix/` | Bug fix |
| `docs/` | Documentation only changes |
| `chore/` | Tooling, config, dependency updates |
| `refactor/` | Code restructuring without behaviour change |
| `test/` | Adding or updating tests |

**Format:** `<prefix>/<issue-number>-short-description`

```bash
# Examples
git checkout -b feat/42-patient-record-sharing
git checkout -b fix/17-wallet-disconnect-loop
git checkout -b docs/21-contributing-guide
```

---

## Commit Message Format

We follow the [Conventional Commits](https://www.conventionalcommits.org/) specification.

**Format:**

```
type(scope): concise summary in present tense

Optional body — explain *what* changed and *why*, not *how*.
Wrap lines at 72 characters.

Closes #<issue-number>
```

**Types:**

| Type | When to use |
| --- | --- |
| `feat` | Introduces a new feature |
| `fix` | Fixes a bug |
| `docs` | Documentation changes only |
| `style` | Formatting, whitespace (no logic change) |
| `refactor` | Code change that is neither a fix nor a feature |
| `test` | Adding or correcting tests |
| `chore` | Build process, tooling, dependency updates |

---

## Pull Request Process

1. **Sync your fork** before starting work:

   ```bash
   git fetch upstream
   git rebase upstream/main
   ```

2. **Open a PR against `main`** — never target another feature branch unless explicitly coordinated.

3. **Fill in the PR template** completely:
   - Clear title following the commit format
   - Summary of what changed and why
   - Link to the related issue using `Closes #<issue-number>`
   - Description of how you tested the change

4. **Review requirements:**
   - At least one approving review from a maintainer is required before merging.
   - All CI checks (build, lint, type-check) must pass.
   - Resolve all review comments before requesting a re-review.

5. **Keep PRs focused** — one logical change per PR. Avoid bundling unrelated fixes.

---

## Stellar Drips Wave Bounties

Heliora participates in **Stellar Wave** cycles via [Drips Wave](https://www.drips.network/wave/stellar). Issues eligible for Wave rewards carry the **`Stellar Wave`** label.

For the full onboarding walkthrough (account setup, Freighter Testnet checks, issue selection, PR attribution, and post-merge payouts), read **[`docs/stellar-drips.md`](./docs/stellar-drips.md)**.

**Quick Checklist for Bounty PRs:**
1. Connect your GitHub account on [drips.network/wave/stellar](https://www.drips.network/wave/stellar).
2. Confirm the target issue is open, unassigned, and has no competing open PR.
3. Branch off `main` using `<type>/<issue-number>-short-description`.
4. Include `Closes #<issue-number>` on its own line in the PR body (and verify the issue appears under GitHub's **Development** sidebar).
5. Run relevant checks below before pushing.

---

## Code Style

The project uses **ESLint** and **Prettier** for consistent formatting.

```bash
# Check for lint errors
npm run lint

# Check formatting
npm run format:check

# Auto-fix formatting
npm run format
```

### Naming Conventions

| Entity | Convention | Example |
| --- | --- | --- |
| React components | PascalCase | `RecordCard.tsx` |
| Hooks | camelCase, `use` prefix | `useRoleRedirect.ts` |
| Zustand stores | camelCase, `use` prefix | `useWalletStore.ts` |
| Utility functions | camelCase | `truncateAddress` |
| Types / Interfaces | PascalCase | `UserRole`, `MedicalRecord` |
| Environment variables | `NEXT_PUBLIC_` prefix for client-side | `NEXT_PUBLIC_API_URL` |

---

## Testing Expectations

- All new features and bug fixes must include relevant tests before a PR can be merged.
- Unit tests live alongside the code they test.
- Run the same checks as CI (`.github/workflows/ci.yml`) before pushing:
  ```bash
  npm run lint
  npm run format:check
  npm test -- --ci --forceExit
  npm run build
  node scripts/check-sri.mjs
  ```
- Aim for meaningful coverage of business logic, edge cases, and error states — not just happy paths.

---

## Documentation & Link Validation

When editing `README.md`, `CONTRIBUTING.md`, or files under `docs/`:

- **Relative file links** (such as `./docs/stellar-drips.md` or `../CONTRIBUTING.md`) must match the exact case-sensitive filename in the repository.
- **Heading anchor links** (such as `#local-development-setup`) must match the GitHub-generated slug for an existing heading.
- **External URLs** must use `https://` and resolve cleanly without typos or dead endpoints.

You can validate all relative file links and heading anchors quickly with Node or Python before committing. For example, run this quick local link check with Python 3:

```bash
python -c "
import pathlib, re
for doc in ['README.md', 'CONTRIBUTING.md', 'docs/stellar-drips.md']:
    p = pathlib.Path(doc)
    text = p.read_text(encoding='utf-8')
    for target in re.findall(r'\]\(([^)#]+)(?:#[^)]*)?\)', text):
        if target.startswith(('http://', 'https://', 'mailto:')):
            continue
        resolved = (p.parent / target).resolve()
        if not resolved.exists():
            raise SystemExit(f'Broken link in {doc}: {target}')
print('All relative documentation links exist.')
"
```

---

## Issue Reporting

### Bug Reports

Open a **Bug Report** issue on GitHub or contact the maintainer:

- A clear, descriptive title
- Steps to reproduce the problem
- Expected vs. actual behaviour
- Browser, OS, and Node.js version
- Relevant console errors or screenshots

---

## Contact & Maintainer

For any questions, security concerns, or direct inquiries:
- **Maintainer:** Aderonke Afolabi
- **Email:** [afolabiaderonke1995@gmail.com](mailto:afolabiaderonke1995@gmail.com)
- **Repository:** [https://github.com/CareConstellation/Heliora](https://github.com/CareConstellation/Heliora)
