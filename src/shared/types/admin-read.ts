/**
 * The outcome of one admin read, as an adapter reports it to the core.
 *
 * Layer: shared types. Types only; imports nothing outside `src/shared/`.
 */

/** Why a supported read has no data on this server. A closed set. */
export type AdminUnavailableReason =
  | 'source_not_installed' // the extension, plugin or schema is absent
  | 'source_not_loaded' // installed but not active (needs configuration and a restart)
  | 'source_disabled' // present and switched off at runtime
  | 'insufficient_privilege' // the role may not read it
  | 'not_a_member' // a cluster-only read on a server that is not in one

/**
 * What an admin read resolves to: data, "not supported by this engine" or "not available on this
 * server". The last two are outcomes of a successful read, not errors.
 *
 * `remedy` is a stable code of the step that would make the read available (§17.4), or `null`
 * when the adapter names none. The service copies it to the envelope unchanged.
 */
export type AdminReadOutcome<T> =
  | {
      /** The read answered. */
      status: 'ok'
      /** What the read returned. */
      data: T
    }
  | {
      /** The engine of the connection cannot answer this read. */
      status: 'not_supported'
    }
  | {
      /** The engine can answer, but not on this server or with this account. */
      status: 'not_available'
      /** Why the read is not available, from a closed set. */
      reason: AdminUnavailableReason
      /** The code of the step that would make the read available, or `null` when none is named. */
      remedy: string | null
    }
