# Persist Endpoint definitions and generate Records dynamically

MockForge uses PostgreSQL to persist **Endpoint**, **Field**, and **Response Override** definitions rather than storing generated **Records**, which are synthesized on the fly via `@faker-js/faker` on every HTTP request and export. This guarantees that CLI changes such as adding a **Field** or updating record counts take effect immediately without stale rows or re-seeding steps.

## Considered Options

- **Persist generated Records in PostgreSQL as JSONB**: Would make repeated requests return identical stateful rows, but any schema edit (`field add`, `field remove`, `endpoint update`) would leave stored rows out of sync and require migration or regeneration workflows.

## Consequences

- Repeated requests to the same **Endpoint** return fresh synthetic **Records** rather than stable IDs unless deterministic seeding is added later.
- The mock server reads **Endpoint** definitions dynamically from PostgreSQL so CLI updates apply live without restarting the server.
