/**
 * The outage classifier type.
 *
 * Layer: types. The rule that applies classifiers to an error is written beside this type.
 */
import type { DatabaseOutageReason } from '../../shared'

/**
 * A classifier for errors the adapter cannot know: an ORM's own error classes, which wrap the
 * driver's and may not keep it on `cause`.
 *
 * @param error - One error value, not its `cause` chain: the core walks the chain.
 * @returns The reason, or `null`/`undefined` when the error is not an outage.
 */
export type DatabaseOutageClassifier = (error: unknown) => DatabaseOutageReason | null | undefined
