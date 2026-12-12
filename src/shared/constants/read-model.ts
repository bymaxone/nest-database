/**
 * The closed sets of the common read model: dataset kinds, session states and the reasons an
 * operation's text is withheld.
 *
 * Layer: shared constants. Imports nothing.
 */

/**
 * The kinds of dataset: a table in PostgreSQL and MySQL, a collection in MongoDB. "Table" and
 * "collection" appear only as values of `kind`.
 *
 * The array is frozen: no caller can add a member at run time.
 */
export const DATASET_KINDS = Object.freeze([
  'table', // PostgreSQL and MySQL
  'collection' // MongoDB
] as const)

/** One dataset kind: a member of {@link DATASET_KINDS}. */
export type DatasetKind = (typeof DATASET_KINDS)[number]

/**
 * The states a session is reported in.
 *
 * The array is frozen: a state is a closed set the admin read returns one count for, so no caller
 * can add a member at run time.
 */
export const SESSION_STATES = Object.freeze([
  'active', // running an operation
  'idle', // connected, waiting for the client
  'idle_in_transaction', // inside an open transaction, not running anything
  'other', // a state the engine reports and this model does not name
  'unknown' // the engine withheld or did not track the state
] as const)

/** One session state: a member of {@link SESSION_STATES}. */
export type SessionState = (typeof SESSION_STATES)[number]

/**
 * Why an operation's text is `null`. A closed set.
 *
 * The array is frozen: no caller can add a member at run time.
 */
export const OPERATION_TEXT_WITHHELD_REASONS = Object.freeze([
  'server_withheld', // the server did not show the text to this account
  'not_recorded', // the source holds no text for the operation
  'possible_literal', // the adapter could not establish that the text carries no constant
  'sensitive_pattern' // the text matched a sensitive pattern (§13.4)
] as const)

/** One reason an operation's text is withheld: a member of {@link OPERATION_TEXT_WITHHELD_REASONS}. */
export type OperationTextWithheldReason = (typeof OPERATION_TEXT_WITHHELD_REASONS)[number]
