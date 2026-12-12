/**
 * The defaults and the bounds of the module options.
 *
 * Layer: configuration constants. Frozen at module level, so no caller can change what an omitted
 * option resolves to.
 */
import type { DatabaseOutageClassifier } from '../outage/classify'

/** The value an omitted `shutdownTimeoutMs` takes, in milliseconds. */
export const DEFAULT_SHUTDOWN_TIMEOUT_MS = 5000

/** The smallest accepted `shutdownTimeoutMs`, in milliseconds. */
export const MIN_SHUTDOWN_TIMEOUT_MS = 100

/** The largest accepted `shutdownTimeoutMs`: the largest delay a timer takes. */
export const MAX_SHUTDOWN_TIMEOUT_MS = 2_147_483_647

/**
 * The alphabet of a connection name. A name is a metric label and a route parameter, so it is
 * closed: a lower-case letter first, then lower-case letters, digits and underscores, 32 at most.
 */
export const DATABASE_CONNECTION_NAME_PATTERN = /^[a-z][a-z0-9_]{0,31}$/

/** The classifiers of a connection that gave none. */
const NO_CLASSIFIERS: readonly DatabaseOutageClassifier[] = Object.freeze([])

/** What an omitted option of one connection resolves to. */
export const DEFAULT_CONNECTION_OPTIONS = Object.freeze({
  isLazy: false,
  isRequiredForReadiness: true,
  outageClassifiers: NO_CLASSIFIERS
})

/** What an omitted module-level option resolves to. */
export const DEFAULT_MODULE_OPTIONS = Object.freeze({
  shutdownTimeoutMs: DEFAULT_SHUTDOWN_TIMEOUT_MS,
  isOutageTranslationEnabled: true
})
