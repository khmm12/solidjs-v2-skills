import { createMemo, onCleanup } from "solid-js";

type Teardown = () => void;
type Emit<T> = (value: T) => void;

/** Channel-aware application service, not a Solid export. */
export type PushSubscribe<K, T> = (key: K, emit: Emit<T>) => Teardown;

/** Single consumer; unbounded FIFO buffer. Use backpressure for sustained load. */
export function subscribeToAsyncIterable<T>(
  listen: (emit: Emit<T>) => Teardown,
): { iterable: AsyncIterable<T>; cancel: Teardown } {
  const buffer: T[] = [];
  let wake: (() => void) | undefined;
  let done = false;
  const unsubscribe = listen(value => {
    if (!done) {
      buffer.push(value);
      wake?.();
    }
  });
  const cancel = () => {
    if (done) return;
    done = true;
    unsubscribe();
    wake?.();
  };
  const iterable: AsyncIterable<T> = {
    async *[Symbol.asyncIterator]() {
      while (true) {
        while (buffer.length) yield buffer.shift()!;
        // Cancellation can happen during yield, before a waiter exists.
        if (done) return;
        await new Promise<void>(resolve => { wake = resolve; });
        wake = undefined;
      }
    },
  };
  return { iterable, cancel };
}

/** Call during owned setup; the returned accessor publishes each yielded value. */
export function createPushSource<K, T>(
  key: () => K,
  subscribe: PushSubscribe<K, T>,
) {
  let cancelPrevious: Teardown | undefined;
  return createMemo(async function* () {
    const currentKey = key();
    // Visible-run cleanup may wait forever for a quiet replacement.
    cancelPrevious?.();
    const { iterable, cancel } = subscribeToAsyncIterable<T>(
      emit => subscribe(currentKey, emit),
    );
    cancelPrevious = cancel;
    onCleanup(cancel);
    yield* iterable;
  });
}
