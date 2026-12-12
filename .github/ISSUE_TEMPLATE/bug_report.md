---
name: Bug report
about: Report a reproducible bug in @bymax-one/nest-database
title: 'bug: '
labels: bug
---

## Summary

<!-- One-sentence description of the bug. -->

## Reproduction

<!-- Minimal steps or a repo link. Include the subpath you were using (core / admin / observability / postgres / testing / shared). -->

1.
2.
3.

## Expected vs actual

- **Expected:**
- **Actual:**

## Environment

- Package version: `@bymax-one/nest-database@`
- Node.js version: `node -v` →
- Package manager: pnpm / npm / yarn
- NestJS version:
- Database engine and server version:
- Driver and its version (e.g. `pg@`):
- Connection name(s) involved, if more than one is registered:
- Topology: single server / primary with replicas / managed service?
- Connection pooler in front (PgBouncer or other) and its pooling mode:
- Slow-operation source set up (e.g. `pg_stat_statements`): yes / no / not relevant
- OS:

## Additional context

<!-- Relevant module configuration and error output. Redact the connection string, passwords and
host names before pasting. -->

## Sensitive-data impact

- [ ] This bug exposes a connection string, a credential, statement text beyond its cap, or an unmasked client address through an error `details`, a log event, a metric or a result of `./admin`.

> If **Yes**, please **STOP** and email `support@bymax.one` instead of opening a public issue — a credential or data exposure is a security report, not a public bug.
