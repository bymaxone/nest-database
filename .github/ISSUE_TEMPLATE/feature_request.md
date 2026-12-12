---
name: Feature request
about: Propose a new feature or extension point
title: 'feat: '
labels: enhancement
---

## Problem

<!-- What are you trying to accomplish that the current API does not support? -->

## Proposed solution

<!-- API shape, subpath it belongs to (core / admin / observability / postgres / testing / shared), and how it would compose with existing primitives. -->

## Alternatives considered

<!-- Other approaches and why they fall short. -->

## Scope

- Affects subpath(s): core / admin / observability / postgres / testing / shared
- Engine(s) concerned: all (common model) / PostgreSQL / a planned adapter (MongoDB, MySQL) / a new engine
- Changes the adapter contract: yes / no
- Breaking change: yes / no
- Requires a new peer dependency: yes / no

## Security / data considerations

<!-- If the feature touches the connection options, an error, or a read of `./admin`, describe how
it preserves the invariants: no credential or connection string in any output, no caller-supplied
query, every admin read bounded and read-only, statement text capped, client addresses masked. -->
