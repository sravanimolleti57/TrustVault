# Prompt log

Entries use the date the prompt was received and link to an actual related commit.

## 2026-12-06

### 1. Initial project instructions

- **Prompt:** Build TrustVault with React/Vite/Bootstrap, Express, MongoDB Atlas, sessions, bcrypt, private uploads, per-request authorization, immediate revocation, and tamper-evident audit logging; develop in phases, document, test, and push each completed logical change.
- **Generated:** Inspected the project folder and Git configuration before proposing any changes.
- **Incorrect or incomplete:** The folder was empty and had no Git repository, remote, or verifiable GitHub CLI authentication, so implementation and pushing could not begin.
- **Correction:** Requested the repository URL, verified the supplied repository, and obtained explicit authorization to proceed with a public repository.
- **Related commit:** [035d32f](https://github.com/sravanimolleti57/TrustVault/commit/035d32f7200365ab3505d09275953a17a68e82f6)

### 2. Authorization and audit requirements

- **Prompt:** Enforce current server-side document permissions on every access, owner-only sharing/revocation/deletion, immediate revocation, and a deterministic, append-only, tamper-evident audit chain with safe concurrent writes.
- **Generated:** Recorded these as mandatory security requirements for the staged implementation.
- **Incorrect or incomplete:** The initial scaffold has no authentication, document, sharing, or audit functionality and cannot yet demonstrate those guarantees.
- **Correction:** The scaffold documentation explicitly states those controls are unimplemented and makes no security claim for document handling; implementation and focused tests remain required in later approved phases.
- **Related commit:** [035d32f](https://github.com/sravanimolleti57/TrustVault/commit/035d32f7200365ab3505d09275953a17a68e82f6)

### 3. Repository setup

- **Prompt:** `https://github.com/sravanimolleti57/TrustVault`
- **Generated:** Checked the repository and confirmed it exists and is empty.
- **Incorrect or incomplete:** The repository was public, contrary to the initial private-until-deadline instruction.
- **Correction:** Asked the user to resolve the conflict; the user explicitly authorized public commits and pushes, overriding that earlier requirement.
- **Related commit:** [035d32f](https://github.com/sravanimolleti57/TrustVault/commit/035d32f7200365ab3505d09275953a17a68e82f6)

### 4. Public repository choice

- **Prompt:** “Keep it public”
- **Generated:** Asked for confirmation because this conflicted with the initial private-until-deadline requirement.
- **Incorrect or incomplete:** The short response did not clearly establish whether the user authorized publishing code despite the original requirement.
- **Correction:** Requested explicit confirmation; the user authorized public commits and pushes.
- **Related commit:** [035d32f](https://github.com/sravanimolleti57/TrustVault/commit/035d32f7200365ab3505d09275953a17a68e82f6)

### 5. Public commit authorization

- **Prompt:** “Yes—override it; proceed with public commits and pushes”
- **Generated:** Proceeded with the initial local Git setup and project scaffold.
- **Incorrect or incomplete:** None identified at this stage; the scaffold still requires installation, tests, and a verified push.
- **Correction:** Run the scaffold checks, record their actual outcomes, then commit and verify the push.
- **Related commit:** [035d32f](https://github.com/sravanimolleti57/TrustVault/commit/035d32f7200365ab3505d09275953a17a68e82f6)
