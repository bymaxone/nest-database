---
applyTo: '**/*.spec.ts,**/*.e2e-spec.ts'
---

# Testing standards

## Gates

- **100% statements, branches, functions and lines.** A hard gate, not a target.
- **100% mutation score** (Stryker, `break: 100`, `ignoreStatic: false`). A mutant is disabled only when no test can kill it, with the reason inline.

## Test structure and naming

```
describe('ClassName')           →  class under test
  describe('#methodName()')     →  instance method (use . for static)
    it('should <outcome> when <condition>')
```

Every `it` states the expected behaviour and carries a comment naming the scenario and the rule it protects.

## Scope: public API only

Test through exported interfaces. Never reach a private member.

## Unit tests

- The core is tested against the fake adapter from `./testing`. No unit test opens a socket.
- An adapter's units are tested against a hand-written double of the driver classes it touches; an end-to-end test checks that double against the real driver.
- Every classifier row has a test for the match and a test for a near miss.
- Every validation rule has a test on each side of its bound.

## Mutation-aware assertions

- Assert the value, not existence: `expect(error.code).toBe('database.unavailable')`, never `toBeDefined()`.
- Test both sides of every `||` / `&&` and both sides of every comparison bound.
- Assert each statement constant by its exact text.

## End-to-end tests

- Real database containers, **pinned by digest**, on the oldest and the newest supported server version.
- The admin API runs under an account that cannot write.
- Every adapter runs every case of `ADAPTER_CONFORMANCE_CASES`. A case is never skipped.
- The sentinel test plants a marker in every credential-bearing option and asserts it appears in no output.
