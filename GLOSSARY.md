# MockForge

MockForge is a CLI tool and local mock HTTP server generator that persists mock API definitions in a database and serves or exports synthetic JSON data.

## Language

**Project**:
A local MockForge workspace paired with a single dedicated database holding its mock API definitions.
_Avoid_: Workspace, tenant, app

**Endpoint**:
A mocked HTTP route uniquely identified by its HTTP method (defaulting to `GET`) and normalized path, configured with a record count, optional latency, and optional error rate.
_Avoid_: Route, resource, API

**Field**:
A named attribute on an **Endpoint** paired with a **Field Type** that defines one property of each generated **Record**.
_Avoid_: Column, property, schema key

**Field Type**:
A value from MockForge's curated catalog of supported data categories used to generate realistic values for a **Field**.
_Avoid_: Data type, faker path, generator type

**Record**:
A single synthetic JSON object produced dynamically for an **Endpoint** from its **Field** definitions when serving a request or exporting data.
_Avoid_: Row, item, fixture, entity

**Response Override**:
A custom HTTP status code and response body configured on an **Endpoint** that deterministically replaces normal **Record** generation until cleared.
_Avoid_: Custom error, static mock, fallback response

**Fault Injection**:
Probabilistic simulation of transient server failures on an **Endpoint** driven by its configured error rate, independent of any **Response Override**.
_Avoid_: Error override, mock error
