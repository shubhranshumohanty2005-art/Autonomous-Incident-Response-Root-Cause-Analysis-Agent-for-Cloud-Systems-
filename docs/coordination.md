# OpsPilot Cross-Agent Coordination Log

> **Rule:** Only the **Lead / Integrator** modifies `packages/shared/`, `docs/api/`, `docker-compose.yml`, `.github/workflows/`, and root configuration files.
> Agents needing a contract change append a structured request below and notify the Lead on the swarm board.

## Request Template

```markdown
### [REQ-XXX] <Short Title>
- **From:** Agent <A|B|C|D>
- **Date:** YYYY-MM-DD
- **Status:** pending | approved | rejected | merged
- **Target contract:** <file path / endpoint / socket event / schema>
- **Change needed:** <exact fields/types/semantics>
- **Reason / blocker:** <why current contract is insufficient>
- **Impact:** <other agents affected>
```

## Active Requests

_None yet. Wave 0 baseline contracts are frozen at tag `wave-0-contracts` once committed._
