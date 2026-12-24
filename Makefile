.PHONY: dev-backend dev-frontend test build-frontend build-linux clean

dev-backend:
	cd backend && go run ./cmd/server

dev-frontend:
	cd frontend && npm run dev

test:
	cd backend && go test -v ./...
	cd frontend && npm run build

build-frontend:
	cd frontend && npm run build
	rm -rf backend/internal/web/dist
	mkdir -p backend/internal/web/dist
	cp -R frontend/dist/. backend/internal/web/dist/

build-linux: build-frontend
	mkdir -p bin
	cd backend && GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -tags embedweb -ldflags="-s -w" -o ../bin/lvn-drive-linux-amd64 ./cmd/server
	@echo "Built single Linux binary: bin/lvn-drive-linux-amd64"

build-local: build-frontend
	mkdir -p bin
	cd backend && CGO_ENABLED=0 go build -tags embedweb -ldflags="-s -w" -o ../bin/lvn-drive ./cmd/server
	@echo "Built local binary: bin/lvn-drive"

check-prod-env:
	./scripts/check-prod-env.sh .env

clean:
	rm -rf bin backend/internal/web/dist frontend/dist
