/**
 * A reader of the Prometheus text exposition format, for the suites that scrape a real endpoint.
 *
 * It reads what `# TYPE` lines and sample lines say and nothing else, so a test asserts on the text
 * a scraper would see and not on the registry object that produced it.
 */

/** One sample line. */
export interface Sample {
  /** The metric name, with any `_bucket`, `_sum` or `_count` suffix. */
  readonly name: string
  /** The label names and values. */
  readonly labels: Readonly<Record<string, string>>
  /** The value. */
  readonly value: number
}

/** A parsed exposition. */
export interface Exposition {
  /** The type each `# TYPE` line declared, by metric name. */
  readonly types: ReadonlyMap<string, string>
  /** Every sample, in the order they appeared. */
  readonly samples: readonly Sample[]
}

/** One `name="value"` pair inside the braces. */
const LABEL_PAIR = /([A-Za-z_][A-Za-z0-9_]*)="((?:[^"\\]|\\.)*)"/g

/** A `# TYPE` line. */
const TYPE_LINE = /^# TYPE (\S+) (\S+)$/

/**
 * Reads the labels of a sample.
 *
 * @param text - The text between the braces.
 * @returns The labels.
 */
function readLabels(text: string | undefined): Record<string, string> {
  const labels: Record<string, string> = {}
  for (const match of (text ?? '').matchAll(LABEL_PAIR)) {
    const [, name, value] = match
    if (name !== undefined && value !== undefined) {
      labels[name] = value
    }
  }
  return labels
}

/**
 * Reads one sample line: a name, optional braces with labels, a space and the value.
 *
 * @param line - The line.
 * @returns The sample.
 * @throws Error when the line has no value.
 */
function readSample(line: string): Sample {
  const split = line.lastIndexOf(' ')
  if (split < 0) {
    throw new Error(`Not an exposition line: ${line}`)
  }
  const head = line.slice(0, split)
  const open = head.indexOf('{')
  const name = open < 0 ? head : head.slice(0, open)
  const labels = open < 0 ? undefined : head.slice(open + 1, head.lastIndexOf('}'))
  return { name, labels: readLabels(labels), value: Number(line.slice(split + 1)) }
}

/**
 * Parses an exposition.
 *
 * @param text - The body of a scrape.
 * @returns The declared types and the samples.
 * @throws Error when a line is neither a comment nor a sample.
 */
export function parseExposition(text: string): Exposition {
  const types = new Map<string, string>()
  const samples: Sample[] = []
  for (const line of text.split('\n')) {
    if (line === '') {
      continue
    }
    const declared = TYPE_LINE.exec(line)
    if (declared?.[1] !== undefined && declared[2] !== undefined) {
      types.set(declared[1], declared[2])
      continue
    }
    if (line.startsWith('#')) {
      continue
    }
    samples.push(readSample(line))
  }
  return { types, samples }
}

/**
 * Selects the samples of one series family whose labels include the given ones.
 *
 * @param exposition - The parsed exposition.
 * @param name - The sample name, suffix included.
 * @param labels - Labels every selected sample must carry.
 * @returns The matching samples.
 */
export function select(
  exposition: Exposition,
  name: string,
  labels: Readonly<Record<string, string>> = {}
): Sample[] {
  return exposition.samples.filter(
    (sample) =>
      sample.name === name &&
      Object.entries(labels).every(([key, value]) => sample.labels[key] === value)
  )
}
