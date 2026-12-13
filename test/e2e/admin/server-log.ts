/**
 * Reads what the server logged, for the suites that prove what the library sends.
 *
 * The server is started with `log_statement = 'all'` and a `log_line_prefix` that names the user
 * and the application, so the lines of one session are told from the others. A simple-protocol
 * statement is logged as `statement: <text>` and an extended-protocol one as `execute <name>:
 * <text>`; a message of several lines continues on lines that begin with a tab.
 *
 * The container's log reaches the test through the Docker log stream, which can trail the server by
 * a moment. Every read therefore runs a sentinel statement through the superuser client first and
 * waits until the sentinel is in the stream: the log is ordered, so everything the server wrote
 * before the sentinel is then in it too.
 */
import { randomBytes } from 'node:crypto'

import { pollUntil } from '../support/poll'

import type { AdminServer } from './admin-fixture'

/** The settings a server needs for its log to be read: every statement, and who ran it. */
export const LOGGING_SETTINGS: Readonly<Record<string, string>> = Object.freeze({
  log_statement: 'all',
  log_line_prefix: '%m [%p] user=%u app=%a | '
})

/** How long the Docker stream may trail the server before a read gives up, in milliseconds. */
const SYNC_TIMEOUT_MS = 20_000

/** One entry of the server's log: its prefix fields and its message, continuation lines joined. */
export interface LogEntry {
  /** The `%u` of the prefix. */
  readonly user: string
  /** The `%a` of the prefix. */
  readonly application: string
  /** The severity word, such as `LOG`, `ERROR`, `DETAIL` or `STATEMENT`. */
  readonly level: string
  /** The message after the severity, lines joined with a line feed. */
  readonly message: string
}

/** The prefix of an entry, up to and including the severity word and its two spaces. */
const ENTRY_START = /^\S+ \S+ \S+ \[\d+\] user=(\S*) app=(\S*) \| ([A-Z0-9]+): {2}/

/** The message of an extended-protocol execution: `execute <name>: <text>`. */
const EXECUTE_PREFIX = /^execute [^:]*: /

/**
 * Parses the server's log into entries.
 *
 * @param text - The log, or a part of it that starts at a line.
 * @returns The entries in order; a line that continues a message is joined to it, and a line that
 * belongs to no entry is dropped.
 */
export function parseLog(text: string): LogEntry[] {
  const entries: { user: string; application: string; level: string; message: string }[] = []
  for (const line of text.split('\n')) {
    const start = ENTRY_START.exec(line)
    if (start !== null) {
      entries.push({
        user: start[1] ?? '',
        application: start[2] ?? '',
        level: start[3] ?? '',
        message: line.slice(start[0].length)
      })
    } else if (line.startsWith('\t')) {
      const last = entries[entries.length - 1]
      if (last !== undefined) {
        last.message += `\n${line.slice(1)}`
      }
    }
  }
  return entries
}

/**
 * Reads the log of the server, once it has caught up with every statement run before the call.
 *
 * @param fixture - The server and its superuser client.
 * @returns The whole log so far.
 */
async function readSettledLog(fixture: AdminServer): Promise<string> {
  const sentinel = `zq_log_sync_${randomBytes(6).toString('hex')}`
  await fixture.superuser.query(`SELECT '${sentinel}'`)
  let log = ''
  await pollUntil(
    'the server log to reach the sentinel',
    async () => {
      log = await fixture.server.readLog()
      return log.includes(sentinel)
    },
    SYNC_TIMEOUT_MS
  )
  return log
}

/**
 * Marks the end of the log, so that a later read returns only what the server wrote after it.
 *
 * @param fixture - The server and its superuser client.
 * @returns An opaque position to give to {@link readRawLines} or {@link readServerStatements}.
 */
export async function markLog(fixture: AdminServer): Promise<number> {
  return (await readSettledLog(fixture)).length
}

/**
 * Returns every line the server wrote after a mark, for the "appears nowhere" assertions.
 *
 * @param fixture - The server and its superuser client.
 * @param since - A position from {@link markLog}.
 * @returns The lines, the superuser's own included.
 */
export async function readRawLines(fixture: AdminServer, since: number): Promise<string[]> {
  return (await readSettledLog(fixture)).slice(since).split('\n')
}

/**
 * Returns the statement texts the server logged for the sessions of one application, in order.
 *
 * @param fixture - The server and its superuser client.
 * @param since - A position from {@link markLog}.
 * @param application - The `application_name` of the sessions to keep.
 * @returns The statement texts exactly as the server logged them.
 */
export async function readServerStatements(
  fixture: AdminServer,
  since: number,
  application: string
): Promise<string[]> {
  const entries = parseLog((await readSettledLog(fixture)).slice(since))
  return entries
    .filter((entry) => entry.level === 'LOG' && entry.application === application)
    .flatMap((entry) => {
      if (entry.message.startsWith('statement: ')) {
        return [entry.message.slice('statement: '.length)]
      }
      const execute = EXECUTE_PREFIX.exec(entry.message)
      return execute === null ? [] : [entry.message.slice(execute[0].length)]
    })
}

/**
 * Returns the entries of the log after a mark that match a severity and a part of the message.
 *
 * @param fixture - The server and its superuser client.
 * @param since - A position from {@link markLog}.
 * @param level - The severity word, such as `ERROR`.
 * @param fragment - A text the message must contain.
 * @returns The matching entries.
 */
export async function readEntries(
  fixture: AdminServer,
  since: number,
  level: string,
  fragment: string
): Promise<LogEntry[]> {
  return parseLog((await readSettledLog(fixture)).slice(since)).filter(
    (entry) => entry.level === level && entry.message.includes(fragment)
  )
}

/**
 * Collapses white space, so a statement compares equal to its constant however it was laid out.
 *
 * @param text - A statement text.
 * @returns The text with every run of white space as one space, trimmed.
 */
export function normaliseStatement(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}
