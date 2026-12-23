# OpsPilot Demo Playbook (Skeleton)

Wave 1 (Agent D) and Wave 3 (Integrator) will populate executable commands and screenshots for the full demo sequence:

1. Start `core`, `observability`, and `demo` Compose profiles.
2. Seed services, historical incidents, and runbooks.
3. Trigger `bad_deploy` chaos scenario on `checkout`.
4. Observe Alertmanager -> correlated single Incident -> parallel LangGraph agent lanes (`logs`, `metrics`, `traces`, `code_change`, `knowledge`) -> `synthesizer` -> `critic`.
5. Inspect dry-run rollback proposal, approve as `operator`/`admin`, verify metric recovery, and export the blameless Markdown postmortem.
