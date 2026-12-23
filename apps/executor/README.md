# OpsPilot Pre-Wave-2 Executor Placeholder

`apps/executor/` is implemented in Wave 2 by Agent B as an isolated remediation executor service with its own identity and network boundary. Only `apps/executor/` may call runtime control endpoints (`/_control/*`).
