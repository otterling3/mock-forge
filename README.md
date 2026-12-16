# MockForge

[![Tests](https://github.com/otterling3/mock-forge/actions/workflows/ci.yml/badge.svg)](https://github.com/otterling3/mock-forge/actions/workflows/ci.yml)
[![Deploy Production](https://github.com/otterling3/mock-forge/actions/workflows/deploy-production.yml/badge.svg)](https://github.com/otterling3/mock-forge/actions/workflows/deploy-production.yml)
[![Test Coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/otterling3/mock-forge/badges/coverage.json)](https://github.com/otterling3/mock-forge/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/otterling3/mock-forge?include_prereleases)](https://github.com/otterling3/mock-forge/releases)
[![Version](https://img.shields.io/github/package-json/v/otterling3/mock-forge)](package.json)
[![Node.js](https://img.shields.io/badge/node-%3E%3D26.0.0-339933?logo=node.js&logoColor=white)](package.json)
[![License](https://img.shields.io/github/license/otterling3/mock-forge)](LICENSE)
[![Last Commit](https://img.shields.io/github/last-commit/otterling3/mock-forge)](https://github.com/otterling3/mock-forge/commits/main)
[![Contributors](https://img.shields.io/github/contributors/otterling3/mock-forge)](https://github.com/otterling3/mock-forge/graphs/contributors)
[![Issues](https://img.shields.io/github/issues/otterling3/mock-forge)](https://github.com/otterling3/mock-forge/issues)

MockForge is a CLI tool and local mock HTTP server generator backed by PostgreSQL. Define mocked **Endpoints** with strongly-typed **Fields**, simulate latency or **Fault Injection**, configure deterministic **Response Overrides**, export synthetic **Records** to JSON, and serve live dynamic mock responses with Fastify.

## Quick Start

### Release Bundle (Requires Node.js >= 26)

Download `mockforge-<version>.zip` from [GitHub Releases](https://github.com/otterling3/mock-forge/releases), extract it, and run directly without installing dependencies:

- **Windows**: `.\mockforge.cmd --help`
- **macOS / Linux**: `./mockforge --help`

### Local CLI

```bash
npm install
npx prisma generate
npm run build
```

Initialize a **Project**, start PostgreSQL, and verify setup:

```bash
node dist/bin/mockforge.js init
node dist/bin/mockforge.js validate
```

Create a mocked **Endpoint** and start the server:

```bash
node dist/bin/mockforge.js endpoint add /users --count 5 --fields id:uuid,name:fullName,email:email
node dist/bin/mockforge.js start
```

Verify the server health check and mocked **Endpoint**:

```bash
curl http://127.0.0.1:3000/_mockforge/health
curl http://127.0.0.1:3000/users
```

### Docker & Docker Compose

Start PostgreSQL and the bundled MockForge server together:

```bash
docker compose up -d --build
curl http://127.0.0.1:3000/_mockforge/health
```

The container runs `npx prisma migrate deploy` on startup, exposes port `3000`, and monitors `http://127.0.0.1:3000/_mockforge/health`.

## CLI Commands

| Command                                                                     | Purpose                                                                                 |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `mockforge init [--force]`                                                  | Scaffold `.env` and `docker-compose.yml`, verify PostgreSQL, and deploy migrations      |
| `mockforge validate`                                                        | Verify environment config, PostgreSQL connectivity, migrations, and persisted endpoints |
| `mockforge endpoint add\|list\|update\|remove`                              | Manage mocked HTTP **Endpoints** (flags or interactive prompts)                         |
| `mockforge field add\|remove`                                               | Add or remove **Fields** on an existing **Endpoint**                                    |
| `mockforge response set\|clear`                                             | Set or clear a deterministic **Response Override** on an **Endpoint**                   |
| `mockforge generate [--out <path>] [--endpoint <path>] [--method <METHOD>]` | Export synthetic **Records** to JSON without starting the server                        |
| `mockforge start [-H host] [-p port]`                                       | Start the Fastify mock HTTP server                                                      |

## Architecture

- **CLI (`src/cli/`)**: Commander-based CLI with Zod validation and `@inquirer/prompts` interactive fallback.
- **Domain & Service (`src/domain/`, `src/services/`)**: Endpoint/Field validation, `MockForgeService`, and the 21-type `FieldGeneratorRegistry` powered by `@faker-js/faker`.
- **Persistence (`src/database/`, `src/repositories/`, `prisma/`)**: PostgreSQL via Prisma 7 (`@prisma/adapter-pg`). Definitions are persisted while **Records** are generated dynamically (ADR-0001).
- **HTTP Server (`src/server/`)**: Fastify runtime dispatching live definitions from PostgreSQL with latency, **Fault Injection**, **Response Overrides**, and `/_mockforge/health`.
- **CI/CD (`.github/workflows/`)**: PostgreSQL-backed CI with v8 coverage badge updates on `badges`, `preview` deployments from `dev`, and `production` releases from `v*` tags / `main` (ADR-0002).
