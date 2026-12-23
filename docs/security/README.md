# OpsPilot Security Design

## Authentication & Second Factor
- **Google Sign-In only** via Firebase Auth client SDK; ID token verified server-side with `firebase-admin`. Firebase Phone Auth is intentionally not used (SMS requires the paid Blaze plan).
- **Email OTP (2FA):** 6-digit CSPRNG code sent via Nodemailer (Gmail SMTP + App Password). Only an HMAC-SHA256 digest is stored in Redis with:
  - 5-minute TTL, single use
  - 5 max verification attempts, then 15-minute lockout
  - 60-second resend cooldown, max 5 sends per hour
  - Constant-time HMAC comparison (`crypto.timingSafeEqual`)
  - Generic error responses to prevent account enumeration
- Dev-only console email transport (`OTP_EMAIL_TRANSPORT=console`) fails startup unconditionally when `NODE_ENV=production`.
- Session cookie: `httpOnly`, `SameSite=Strict`, `Secure` (enforced in production). Optional revocable 7-day trusted-device cookie.

## Authorization
- Roles: `viewer` (read-only), `operator` (approve low/medium-risk actions), `admin` (high-risk approvals, kill switch, users, API keys).
- Enforced server-side on every REST route and Socket.IO room/event subscription.

## Remediation & Prompt-Injection Safety
- Remediation executor accepts **only** allow-listed typed actions (`restart`, `rollback`, `scale`, `feature_flag`). No free-form shell execution from any LLM.
- Dry-run preview by default, mandatory human approval (15-minute expiry), global kill switch, post-action metric verification, and append-only `AuditLog`.
- Logs, commit messages, and RAG documents are wrapped as untrusted data before LLM prompting and tested against adversarial prompt-injection payloads.

## Machine Ingestion
- Hashed API keys (SHA-256 with pepper, prefix shown once).
- HMAC-SHA256 signed webhooks with timestamp replay check and idempotency keys.
