.PHONY: setup up up-obs down mock seed chaos test eval lint typecheck typecheck-ai

PROFILE ?= core
SCENARIO ?= bad_deploy
PYTHON_BIN ?= $(shell if [ -x apps/ai/.venv/Scripts/python.exe ]; then echo apps/ai/.venv/Scripts/python.exe; elif [ -x apps/ai/.venv/bin/python ]; then echo apps/ai/.venv/bin/python; else echo python3; fi)

setup:
	pnpm install --frozen-lockfile
	python3.11 -m venv apps/ai/.venv || py -3.11 -m venv apps/ai/.venv
	$(PYTHON_BIN) -m pip install -r apps/ai/requirements-wave0.txt

up:
	docker compose --profile $(PROFILE) up -d

up-obs:
	docker compose --profile core --profile observability up -d

down:
	docker compose --profile core --profile observability --profile demo down

mock:
	pnpm mock:server

seed:
	pnpm seed

chaos:
	@echo "Use demo/chaos/$(SCENARIO)/start.(sh|ps1) and stop.(sh|ps1)"

lint:
	pnpm lint
	$(PYTHON_BIN) -m ruff check apps/ai

typecheck-ai:
	@if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then \
		docker run --rm -v "$(CURDIR)/apps/ai:/workspace/apps/ai:ro" -v opspilot-mypy-cache:/tmp/mypy-cache -w /workspace/apps/ai python:3.11-slim \
			sh -c "pip install -q --no-cache-dir pydantic==2.14.4 fastapi==0.168.4 mypy==2.5.0 types-PyYAML types-jsonschema && mypy --cache-dir /tmp/mypy-cache app"; \
	else \
		$(PYTHON_BIN) -m mypy apps/ai/app; \
	fi

typecheck:
	pnpm typecheck
	$(MAKE) typecheck-ai

test:
	pnpm test
	$(PYTHON_BIN) -m pytest apps/ai/tests

eval:
	@echo "Run evaluation suite via eval/runner after Wave 2."
