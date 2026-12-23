# OpsPilot Playwright E2E Suite (`apps/web/tests/e2e/`)

Standalone end-to-end tests covering:
1. Login & 6-box Email OTP flow
2. Incident detail evidence viewer, ranked hypotheses, score breakdown, and untrusted-data banner
3. XSS script-injection in log text rendered as escaped plain text (never executed)
4. Viewer RBAC guard (restricted `/approvals` route + disabled Approve button)
5. Approval confirmation modal displaying target service, versions, dry-run diff, and rollback plan
6. Postmortem Markdown export download (`.md` filename + required review sections)

## Run Locally

```powershell
# Using npx (no modification to repo pnpm-lock.yaml required):
npx --yes @playwright/test test --config=apps/web/tests/e2e/playwright.config.ts
```

If Playwright browsers are not yet installed:
```powershell
npx --yes playwright install chromium
```

To target an already-running Vite server instead of auto-starting on port `5176`:
```powershell
$env:E2E_BASE_URL = "http://127.0.0.1:5174"
npx --yes @playwright/test test --config=apps/web/tests/e2e/playwright.config.ts
```
