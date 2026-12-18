import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from 'react'

export type StoredWriteQueue<T> = { pending?: { value: T; done: Promise<void> } }

type SerializedStoredState<T, Write> = {
  value: T
  setValue: Dispatch<SetStateAction<T>>
  persist: (next: Write) => void
  refresh: () => void
  adoptStored: (stored: T) => void
}

// Serialize optimistic saves; refresh must not overwrite pending choices, and rejected writes must reconcile to storage.
export function useSerializedStoredState<T>(
  initial: T | (() => T),
  load: () => Promise<T>,
  save: (value: T) => Promise<void>,
  sharedQueue: StoredWriteQueue<T>
): SerializedStoredState<T, T>
export function useSerializedStoredState<T, Write = T>(
  initial: T | (() => T),
  load: () => Promise<T>,
  save: (value: Write) => Promise<void>
): SerializedStoredState<T, Write>
export function useSerializedStoredState<T, Write = T>(
  initial: T | (() => T),
  load: () => Promise<T>,
  save: (value: Write) => Promise<void>,
  sharedQueue?: StoredWriteQueue<Write>
): SerializedStoredState<T, Write> {
  const localQueue = useRef<StoredWriteQueue<Write>>({})
  // The shared-queue overload requires queued writes to be state snapshots.
  const [value, setValue] = useState<T>(
    sharedQueue?.pending ? (sharedQueue.pending.value as unknown as T) : initial
  )
  const writeSeqRef = useRef(0)
  const pendingWritesRef = useRef(0)

  const refresh = useCallback(() => {
    const refreshSeq = writeSeqRef.current
    const pending = sharedQueue?.pending
    void (pending ? pending.done.then(load) : load()).then((stored) => {
      if (pendingWritesRef.current > 0 || refreshSeq !== writeSeqRef.current) {
        return
      }
      setValue(stored)
    })
  }, [load, sharedQueue])

  const persist = useCallback(
    (next: Write) => {
      writeSeqRef.current += 1
      pendingWritesRef.current += 1
      const queue = sharedQueue ?? localQueue.current
      const chain: Promise<void> = (queue.pending?.done ?? Promise.resolve())
        .then(() => save(next))
        .then(
          () => false,
          () => true
        )
        .then((refused) => {
          if (queue.pending?.done === chain) {
            delete queue.pending
          }
          pendingWritesRef.current -= 1
          // Read back refused writes only once queued writes no longer own the screen, or the read could undo newer optimism.
          if (refused && pendingWritesRef.current === 0) {
            refresh()
          }
        })
      queue.pending = { value: next, done: chain }
    },
    [sharedQueue, refresh, save]
  )

  // External writes invalidate refreshes started before they landed.
  const adoptStored = useCallback((stored: T) => {
    writeSeqRef.current += 1
    setValue(stored)
  }, [])

  return { value, setValue, persist, refresh, adoptStored }
}
