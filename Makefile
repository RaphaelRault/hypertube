COMPOSE = docker compose
comma := ,

# Media storage (films can weigh several GB): at 42, use the large network share
# /sgoinfre/goinfre/Perso/<login> instead of the small /goinfre. Override with: make MEDIA_DIR=/path
SGOINFRE := /sgoinfre/goinfre/Perso/$(USER)
MEDIA_DIR ?= $(shell [ -d "$(SGOINFRE)" ] && [ -w "$(SGOINFRE)" ] && echo "$(SGOINFRE)/hypertube-media")
export MEDIA_DIR

# Addresses other computers of the network can use to reach this site
APP_PORT := $(shell grep -E '^APP_PORT=' .env 2>/dev/null | cut -d= -f2 | tr -d ' ')
APP_PORT := $(if $(APP_PORT),$(APP_PORT),8080)
HOST_NAME := $(shell hostname -f 2>/dev/null)
HOST_IP := $(shell hostname -I 2>/dev/null | awk '{print $$1}')
EXTRA_ORIGINS ?= http://localhost:$(APP_PORT),http://127.0.0.1:$(APP_PORT)$(if $(HOST_NAME),$(comma)http://$(HOST_NAME):$(APP_PORT))$(if $(HOST_IP),$(comma)http://$(HOST_IP):$(APP_PORT))
export EXTRA_ORIGINS

all: up

env:
	@./scripts/init-env.sh

check:
	@./scripts/check-env.sh

doctor:
	@./scripts/doctor.sh

urls:
	@echo "Network    -> $(if $(HOST_NAME),http://$(HOST_NAME):$(APP_PORT) )$(if $(HOST_IP),http://$(HOST_IP):$(APP_PORT))"

up: env
	@./scripts/check-env.sh
	@if [ -n "$(MEDIA_DIR)" ]; then mkdir -p "$(MEDIA_DIR)" && echo "Media storage -> $(MEDIA_DIR)"; else echo "Media storage -> Docker volume"; fi
	$(COMPOSE) build
	$(COMPOSE) up -d
	@i=0; while [ $$i -lt 40 ]; do \
		curl -s -m 2 http://localhost:$(APP_PORT)/web/auth/me 2>/dev/null | grep -q '"ok":true' && break; \
		i=$$((i+1)); sleep 2; \
	done; \
	if [ $$i -ge 40 ]; then echo "!! The site does not answer: diagnosis below"; ./scripts/doctor.sh; fi
	@echo "Hypertube  -> $$(grep ^PUBLIC_URL .env | cut -d= -f2)"
	@$(MAKE) --no-print-directory urls
	@echo "Mailpit    -> http://localhost:8025 (this computer only)"

down:
	$(COMPOSE) down

logs:
	$(COMPOSE) logs -f backend

re: down up

clean:
	$(COMPOSE) down -v --remove-orphans

fclean: clean
	$(COMPOSE) down -v --rmi local

.PHONY: all env check doctor urls up down logs re clean fclean
