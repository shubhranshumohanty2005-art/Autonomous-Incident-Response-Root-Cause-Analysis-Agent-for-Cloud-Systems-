.PHONY: setup up up-obs down mock seed chaos test eval lint typecheck

PROFILE ?= core
SCENARIO ?= bad_deploy

setup:
	pnpm install
	py -3.11 -m venv apps/ai/.venv
	apps/ai/.venv/Scripts/pip install -r apps/ai/requirements-wave0.txt

up:
	docker compose --profile $(PROFILE) up -d

up-obs:
	docker compose --profile core --profile observability up -d

down:
	docker compose --profile core --profile observability --profile demo down

mock:
	pnpm mock:server

seed:
	@echo "Seed script wired by Agent D in Wave 1 (scripts/seed.ts)."

chaos:
	@echo "Run chaos scenario $(SCENARIO) after Agent D completes demo/chaos/$(SCENARIO) in Wave 1."

lint:
	pnpm lint
	pnpm lint:ai

typecheck:
	pnpm typecheck
	pnpm typecheck:ai

test:
	pnpm test
	pnpm test:ai

eval:
	@echo "Evaluation runner wired by Agent D in Wave 2 (eval/runner/)."
