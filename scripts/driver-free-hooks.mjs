/**
 * Resolution hooks that make the PostgreSQL driver unresolvable.
 *
 * Loaded with `node --import` by the driver-free gate. The synchronous hooks of `node:module`
 * cover both `import` and `require()`, so a built entry that touches `pg` (or a `pg-*` package)
 * at load time fails exactly as it would on a machine where the driver is not installed.
 */
import { registerHooks } from 'node:module'

/** `pg`, a `pg/...` subpath or a `pg-...` package; a relative specifier never starts with `pg`. */
const HIDDEN_DRIVER = /^pg(?:[/-]|$)/

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (HIDDEN_DRIVER.test(specifier)) {
      throw Object.assign(new Error(`Cannot find module '${specifier}'`), {
        code: 'MODULE_NOT_FOUND'
      })
    }
    return nextResolve(specifier, context)
  }
})
