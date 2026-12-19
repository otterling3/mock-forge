## Scope Rules

You must follow these rules without exceptions:

1. **Ask, Don't Assume**: If a requirement is ambiguous or seems to require changes outside the stated scope, stop and ask for clarification before writing code.
2. **Zero Unsolicited Changes**: Only modify code, files, or configurations explicitly requested in the prompt. Do not refactor, reformat, "clean up," or optimize adjacent code.

## Agent skills

### Issue tracker

GitHub Issues in `otterling3/mock-forge` via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-label vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.
