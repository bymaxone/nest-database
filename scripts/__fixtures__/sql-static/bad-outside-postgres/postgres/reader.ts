import { STORE_SIZE } from './sql/statements'

/** The part of a driver client the fixture calls. */
interface Queryable {
  query(text: unknown): Promise<unknown>
}

/** A constant statement inside `postgres/` is the accepted form. */
export async function run(client: Queryable): Promise<void> {
  await client.query(STORE_SIZE)
}
