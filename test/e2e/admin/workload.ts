/**
 * The fixed workload of representative statements the operation-text suite measures.
 *
 * The list is fixed so the share of withheld texts is comparable between runs: adding, removing or
 * rewording a statement changes the number it reports, so a change here is a change of the
 * measurement and is recorded as one. Each entry is a statement an application or an ORM sends:
 * parameterised selects, inserts, updates and joins; an `IN` list written inline with three and
 * with seven constants; an ordinal in `ORDER BY`; an inline `LIMIT`; a statement with a leading
 * tag comment; a statement on a table whose name holds a sensitive word; a utility statement with a
 * constant; a statement with `TRUE`, `FALSE` and `IS NULL`; and a cast with a type modifier.
 */

/** The tables the workload reads and writes; the suite creates them. */
export const WORKLOAD_SCHEMA = Object.freeze([
  'CREATE TABLE orders (id integer PRIMARY KEY, total numeric(10, 2), flag boolean, deleted_at timestamptz, status text, customer_id integer)',
  'CREATE TABLE customers (id integer PRIMARY KEY, name text)',
  'CREATE TABLE password_resets (id integer PRIMARY KEY, owner_id integer)'
])

/** One statement of the workload. */
export interface WorkloadStatement {
  /** What the statement stands for, in the report. */
  readonly label: string
  /** The statement text, as the application sends it. */
  readonly sql: string
  /** Its bind values, when it takes any. */
  readonly values?: readonly unknown[]
}

/** The statements, each run the same number of times by the suite. */
export const WORKLOAD: readonly WorkloadStatement[] = Object.freeze([
  { label: 'select by id', sql: 'SELECT id FROM orders WHERE id = $1', values: [1] },
  {
    label: 'insert',
    sql: 'INSERT INTO orders (id, total, status) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING',
    values: [1, '19.90', 'new']
  },
  { label: 'update', sql: 'UPDATE orders SET status = $1 WHERE id = $2', values: ['paid', 1] },
  {
    label: 'join',
    sql: 'SELECT o.id, c.name FROM orders AS o JOIN customers AS c ON c.id = o.customer_id WHERE o.id = $1',
    values: [1]
  },
  { label: 'inline IN, 3 constants', sql: 'SELECT id FROM orders WHERE id IN (1, 2, 3)' },
  {
    label: 'inline IN, 7 constants',
    sql: 'SELECT id FROM orders WHERE id IN (1, 2, 3, 4, 5, 6, 7)'
  },
  { label: 'ORDER BY ordinal', sql: 'SELECT id, total FROM orders ORDER BY 1' },
  { label: 'inline LIMIT', sql: 'SELECT id FROM orders LIMIT 10' },
  {
    label: 'leading tag comment',
    sql: '/* route: report */ SELECT id FROM orders WHERE id = $1',
    values: [1]
  },
  {
    label: 'table with a sensitive name',
    sql: 'SELECT id FROM password_resets WHERE owner_id = $1',
    values: [1]
  },
  {
    label: 'utility statement with a constant',
    sql: 'CREATE TABLE IF NOT EXISTS workload_default (id integer DEFAULT 42)'
  },
  {
    label: 'TRUE, FALSE and IS NULL',
    sql: 'SELECT id FROM orders WHERE flag = TRUE AND deleted_at IS NULL AND flag <> FALSE'
  },
  {
    label: 'cast with a type modifier',
    sql: 'SELECT id FROM orders WHERE total = $1::numeric(10, 2)',
    values: ['19.90']
  }
])

/** How many times the suite runs each statement. */
export const WORKLOAD_RUNS = 3
