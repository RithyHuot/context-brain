# Security Policy

Context Brain handles source code, embeddings, and authentication tokens, and it spawns local CLI subprocesses. We take security reports seriously and appreciate the community's help in keeping the project safe.

## Reporting a vulnerability

**Please do not open a public GitHub issue for security reports.**

To report a vulnerability, contact the maintainers privately at: `<MAINTAINER_CONTACT>`

(GitHub Security Advisories on this repository are also accepted.)

Include in your report:

- A description of the issue and its potential impact
- Steps to reproduce, or a proof-of-concept
- The affected version (commit SHA or release tag)
- Any suggested mitigation if you have one in mind

We aim to acknowledge reports within 5 business days and to provide a remediation plan or a fix within 30 days for confirmed vulnerabilities. Critical issues will be prioritized.

## Scope

The areas most worth scrutinizing:

- **MCP HTTP gateway** (`src/mcp/gateway/`) — per-turn HMAC tokens, session pinning, path validation against the collection's `sourcePath`
- **CLI subprocess spawning** (`src/chat/`) — env allowlist, argument construction, child process boundaries
- **Path validation** (`src/mcp/validation/path-validator.ts`) — directory traversal protection used by all workspace tools
- **Database access** — input validation at route boundaries, parameterized queries, optimistic locking
- **Auth tokens and secrets** — handling of `MCP_GATEWAY_TOKEN_SECRET` and any user-provided credentials

## Out of scope

- Vulnerabilities that require local privileged access on the machine running Context Brain
- Findings that depend on a misconfigured deployment (e.g. exposing the API to the public internet without authentication in front of it — this project is designed for trusted local/private use)
- Attacks against third-party dependencies that have not yet been published as advisories upstream

## Disclosure

We follow coordinated disclosure. Once a fix is available, we will publish the advisory and credit the reporter (unless anonymity is requested).
