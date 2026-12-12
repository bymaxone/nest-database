/**
 * The engine-neutral pool budget.
 *
 * The core defines the pool budget so that every adapter names the same five things the same way
 * and validates them with the same function. The core's option interface file re-exports both
 * types.
 *
 * Layer: shared types. Types only; imports nothing outside `src/shared/`.
 */

/**
 * Engine-neutral pool budget. An adapter maps each field onto its driver.
 *
 * `min` defaults to `0`, and a busy service should raise it: with `min: 0` an idle spell longer
 * than `idleTimeoutMs` reaps the pool to nothing, and the next burst pays for opening every
 * connection it needs (a transport and authentication handshake each) while requests queue. A
 * floor, for example `min: 10` on a pool of `max: 20`, keeps those connections through the idle
 * spell. The default stays `0` because it is the same for every engine and the least surprising on
 * a small server.
 */
export interface DatabasePoolOptions {
  /** Most connections the application pool opens. Integer, 1 to 1000. Default: 10. */
  max?: number
  /** Connections kept open through idle spells. Integer, 0 to `max`. Default: 0. */
  min?: number
  /** How long a caller waits for a connection before `database.unavailable`. 100 to 2147483647 ms. Default: 10000. */
  acquireTimeoutMs?: number
  /** How long an idle connection above `min` is kept. 0 (never reaped) to 2147483647 ms. Default: 10000. */
  idleTimeoutMs?: number
  /** Age after which a connection is replaced. 0 (no limit) to 2147483647 ms. Default: 0. */
  maxLifetimeMs?: number
}

/** The neutral pool budget with every library default applied, as `validatePoolOptions` returns it. */
export type ResolvedDatabasePoolOptions = Readonly<Required<DatabasePoolOptions>>
