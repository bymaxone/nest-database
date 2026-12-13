/**
 * Unit tests for `InFlightReads`.
 *
 * Layer: unit.
 * Goal: a read is shared by key, its waiters are counted, the last one to leave cancels it and
 * removes it at once, and what happens when it settles is one synchronous step that touches the
 * registry only for a read that is still current.
 * Mocks: a scripted read, a deferred promise settled by hand.
 */
import { InFlightReads } from './in-flight-reads'

/** A promise settled by hand. */
interface Deferred<T> {
  readonly promise: Promise<T>
  resolve(value: T): void
  reject(error: unknown): void
}

/**
 * Builds a deferred promise.
 *
 * @returns The promise and the two ways to settle it.
 */
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

/**
 * Lets every promise callback that is ready run.
 *
 * @returns A promise that resolves after the microtask queue drained.
 */
async function flush(): Promise<void> {
  await new Promise<void>((resolve) => {
    setImmediate(resolve)
  })
}

describe('InFlightReads: sharing', () => {
  /** A key with no read in flight cannot be joined. */
  it('has nothing to join for a key that is not in flight', () => {
    // Arrange
    const reads = new InFlightReads<string>()

    // Act
    const joined = reads.join('k')

    // Assert
    expect(joined).toBeUndefined()
  })

  /** `start` registers the read with one waiter and hands it a signal that is not aborted. */
  it('registers a started read with one waiter and a live signal', () => {
    // Arrange
    const reads = new InFlightReads<string>()
    const run = jest.fn((signal: AbortSignal): Promise<string> => {
      expect(signal.aborted).toBe(false)
      return deferred<string>().promise
    })

    // Act
    const read = reads.start('k', run, jest.fn())

    // Assert
    expect(read.waiters).toBe(1)
    expect(read.isSettled).toBe(false)
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0]?.[0]).toBe(read.controller.signal)
    expect(read.controller.signal.aborted).toBe(false)
  })

  /** A second caller of the key joins the same read and is counted. */
  it('lets a second caller join the read and counts it', () => {
    // Arrange
    const reads = new InFlightReads<string>()
    const started = reads.start('k', () => deferred<string>().promise, jest.fn())

    // Act
    const joined = reads.join('k')

    // Assert
    expect(joined).toBe(started)
    expect(started.waiters).toBe(2)
  })

  /** Reads of other keys are not joined. */
  it('does not let a read of another key be joined', () => {
    // Arrange
    const reads = new InFlightReads<string>()
    reads.start('a', () => deferred<string>().promise, jest.fn())

    // Act
    const joined = reads.join('b')

    // Assert
    expect(joined).toBeUndefined()
  })
})

describe('InFlightReads: a read that settles while current', () => {
  /** The value is handed over while the entry is still registered, then the entry goes. */
  it('calls onResolved once while the registry still holds the entry, then removes it', async () => {
    // Arrange
    const reads = new InFlightReads<string>()
    const run = deferred<string>()
    const seen: unknown[] = []
    const onResolved = jest.fn((value: string) => {
      seen.push(value, reads.join('k') !== undefined)
    })
    const read = reads.start('k', () => run.promise, onResolved)

    // Act
    run.resolve('value')
    const value = await read.promise

    // Assert
    expect(value).toBe('value')
    expect(onResolved).toHaveBeenCalledTimes(1)
    expect(seen).toStrictEqual(['value', true])
    expect(read.isSettled).toBe(true)
  })

  /** Once the promise the waiters hold has resolved, nothing is left to join. */
  it('has nothing to join once the promise of the read has resolved', async () => {
    // Arrange
    const reads = new InFlightReads<string>()
    const run = deferred<string>()
    const read = reads.start('k', () => run.promise, jest.fn())
    run.resolve('value')

    // Act
    await read.promise

    // Assert
    expect(reads.join('k')).toBeUndefined()
  })

  /** A read that rejects is removed and never reported as resolved. */
  it('removes a read that rejects and never calls onResolved', async () => {
    // Arrange
    const reads = new InFlightReads<string>()
    const run = deferred<string>()
    const onResolved = jest.fn()
    const read = reads.start('k', () => run.promise, onResolved)
    const failure = new Error('failed')

    // Act
    run.reject(failure)
    const error: unknown = await read.promise.catch((reason: unknown) => reason)

    // Assert
    expect(error).toBe(failure)
    expect(onResolved).not.toHaveBeenCalled()
    expect(read.isSettled).toBe(true)
    expect(reads.join('k')).toBeUndefined()
  })

  /** The registry does not hold on to a settled read: the key can be started again. */
  it('lets the key be started again after the read settled', async () => {
    // Arrange
    const reads = new InFlightReads<string>()
    const first = deferred<string>()
    const firstRead = reads.start('k', () => first.promise, jest.fn())
    first.resolve('one')
    await firstRead.promise

    // Act
    const secondRead = reads.start('k', () => deferred<string>().promise, jest.fn())

    // Assert
    expect(secondRead).not.toBe(firstRead)
    expect(reads.join('k')).toBe(secondRead)
  })
})

describe('InFlightReads: leaving', () => {
  /** A waiter that leaves while others remain does not cancel the read. */
  it('does not cancel the read while a waiter remains', () => {
    // Arrange
    const reads = new InFlightReads<string>()
    const read = reads.start('k', () => deferred<string>().promise, jest.fn())
    reads.join('k')

    // Act
    reads.leave('k', read)

    // Assert
    expect(read.waiters).toBe(1)
    expect(read.controller.signal.aborted).toBe(false)
    expect(reads.join('k')).toBe(read)
  })

  /** The last waiter to leave cancels the read and removes it at once. */
  it('aborts the signal and removes the entry when the last waiter leaves', () => {
    // Arrange
    const reads = new InFlightReads<string>()
    const read = reads.start('k', () => deferred<string>().promise, jest.fn())

    // Act
    reads.leave('k', read)

    // Assert
    expect(read.waiters).toBe(0)
    expect(read.controller.signal.aborted).toBe(true)
    expect(reads.join('k')).toBeUndefined()
  })

  /** A cancelled read is never joined: the next caller of the key starts a fresh one. */
  it('lets the next caller start a fresh read after a cancellation', () => {
    // Arrange
    const reads = new InFlightReads<string>()
    const cancelled = reads.start('k', () => deferred<string>().promise, jest.fn())
    reads.leave('k', cancelled)

    // Act
    const fresh = reads.start('k', () => deferred<string>().promise, jest.fn())

    // Assert
    expect(fresh).not.toBe(cancelled)
    expect(fresh.controller.signal.aborted).toBe(false)
    expect(reads.join('k')).toBe(fresh)
  })

  /** A waiter that leaves a read that already settled aborts nothing. */
  it('does not abort a read that already settled', async () => {
    // Arrange
    const reads = new InFlightReads<string>()
    const run = deferred<string>()
    const read = reads.start('k', () => run.promise, jest.fn())
    run.resolve('value')
    await read.promise

    // Act
    reads.leave('k', read)

    // Assert
    expect(read.waiters).toBe(0)
    expect(read.controller.signal.aborted).toBe(false)
  })

  /** Leaving a cancelled read does not remove a newer read of the same key. */
  it('leaves a newer read of the key in the registry', () => {
    // Arrange
    const reads = new InFlightReads<string>()
    const cancelled = reads.start('k', () => deferred<string>().promise, jest.fn())
    reads.join('k')
    reads.leave('k', cancelled)
    reads.leave('k', cancelled)
    const fresh = reads.start('k', () => deferred<string>().promise, jest.fn())

    // Act
    reads.leave('k', cancelled)

    // Assert
    expect(reads.join('k')).toBe(fresh)
    expect(fresh.controller.signal.aborted).toBe(false)
  })
})

describe('InFlightReads: a read that is no longer current', () => {
  /** A cancelled read that resolves late neither reports nor removes anything. */
  it('does not call onResolved for a cancelled read that resolves late', async () => {
    // Arrange
    const reads = new InFlightReads<string>()
    const run = deferred<string>()
    const onResolved = jest.fn()
    const read = reads.start('k', () => run.promise, onResolved)
    reads.leave('k', read)

    // Act
    run.resolve('late')
    await read.promise
    await flush()

    // Assert
    expect(onResolved).not.toHaveBeenCalled()
    expect(read.isSettled).toBe(true)
  })

  /** A cancelled read that rejects late touches nothing either. */
  it('ignores a cancelled read that rejects late', async () => {
    // Arrange
    const reads = new InFlightReads<string>()
    const run = deferred<string>()
    const onResolved = jest.fn()
    const read = reads.start('k', () => run.promise, onResolved)
    reads.leave('k', read)

    // Act
    run.reject(new Error('late'))
    const error: unknown = await read.promise.catch((reason: unknown) => reason)

    // Assert
    expect(error).toBeInstanceOf(Error)
    expect(onResolved).not.toHaveBeenCalled()
    expect(reads.join('k')).toBeUndefined()
  })

  /** A cancelled read that resolves after a second start leaves the second entry in the map. */
  it('keeps the second read when the cancelled one resolves late', async () => {
    // Arrange
    const reads = new InFlightReads<string>()
    const first = deferred<string>()
    const firstResolved = jest.fn()
    const cancelled = reads.start('k', () => first.promise, firstResolved)
    reads.leave('k', cancelled)
    const second = reads.start('k', () => deferred<string>().promise, jest.fn())

    // Act
    first.resolve('late')
    await cancelled.promise
    await flush()

    // Assert
    expect(firstResolved).not.toHaveBeenCalled()
    expect(reads.join('k')).toBe(second)
  })

  /** A cancelled read that rejects after a second start leaves the second entry in the map. */
  it('keeps the second read when the cancelled one rejects late', async () => {
    // Arrange
    const reads = new InFlightReads<string>()
    const first = deferred<string>()
    const cancelled = reads.start('k', () => first.promise, jest.fn())
    reads.leave('k', cancelled)
    const second = reads.start('k', () => deferred<string>().promise, jest.fn())

    // Act
    first.reject(new Error('late'))
    await cancelled.promise.catch(() => undefined)
    await flush()

    // Assert
    expect(reads.join('k')).toBe(second)
  })
})
