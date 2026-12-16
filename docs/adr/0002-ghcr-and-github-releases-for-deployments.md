# Target GHCR and GitHub Releases for preview and production deployments

MockForge is distributed as a CLI tool and self-hosted Dockerized mock server rather than a hosted SaaS, so its two CI/CD deployment environments (`preview` and `production`) publish Docker images to GitHub Container Registry (GHCR) and bundled releases to GitHub Releases instead of deploying to an external cloud provider. Both paths authenticate exclusively with `GITHUB_TOKEN`, avoiding third-party hosting costs and secret management while still providing distinct prerelease (`dev` → `preview`) and release (`v*` tags → `production`) tracks.

## Considered Options

- **Hosted cloud deployment (Render / Railway / Fly.io)**: Would expose a live hosted mock server URL, but adds ongoing hosting cost, external credentials, and doesn't match a local developer CLI workflow.
- **npm registry publishing**: Useful for global `npm install`, but can be layered onto the existing `production` and `preview` workflows later without changing the core release pipeline.
