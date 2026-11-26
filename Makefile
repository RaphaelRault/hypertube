COMPOSE = docker compose

all: up

env:
	@./scripts/init-env.sh

up: env
	$(COMPOSE) up --build -d
	@echo "Hypertube  -> $$(grep ^PUBLIC_URL .env | cut -d= -f2)"
	@echo "Mailpit    -> http://localhost:8025"

down:
	$(COMPOSE) down

logs:
	$(COMPOSE) logs -f backend

re: down up

clean:
	$(COMPOSE) down -v --remove-orphans

fclean: clean
	$(COMPOSE) down -v --rmi local

.PHONY: all env up down logs re clean fclean
