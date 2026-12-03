# Subscription sources

## Latest snapshots

Use `createMemo(() => from(...))` from `solid-js`. **`from` returns an async
iterable, not an accessor**; the memo returns the resolved-value accessor.
Read changing props in compute before passing them to the subscription:

```tsx
import { createMemo, from, Loading } from "solid-js";

function LatestChannel(props: {
  channel: string;
  subscribe: (channel: string, next: (value: string) => void, error: (error: unknown) => void) => () => void;
}) {
  const message = createMemo(() => {
    const channel = props.channel;
    const subscribe = props.subscribe;
    return from<string>((next, error) => subscribe(channel, next, error));
  });
  return <Loading fallback={<p>Connecting…</p>}><p>{message()}</p></Loading>;
}
```

| Input to `from` | Delivery |
|---|---|
| Callback subscription or Observable | Latest snapshot between pulls; a waiting pull receives `3` from synchronous emissions `1, 2, 3` |
| AsyncIterable | Every yielded value passes through; no subscription coalescing |

A synchronous emission during subscribe avoids an initial loading frame.
The adapter closes its source promptly on supersede or disposal. That cancellation
is independent of owner cleanup: a visible run's `onCleanup` waits until its
replacement commits or its owner is disposed. Replacement work must not wait for
that cleanup.

This implementation needs no custom buffer. When asked to contrast a lossless
alternative, explain its queued delivery; do not add a partial buffer sketch.

## Lossless messages

When every message matters, copy [push-source.ts](push-source.ts) into an
application module such as `src/lib/push-source.ts`. It contains the complete
buffered adapter **and** its owner wrapper. Use the module unchanged; adapt the
service at its boundary. In an answer requesting all adapter code, include that
file's contents too, not only an import or an invented abbreviated replacement.
Do not import from an installed skill directory at application runtime.

These are application helpers, not `solid-js` exports. `PushSubscribe<K, T>`
takes **two** arguments, `(key, emit)`. The internal adapter's `listen(emit)` takes
one; those callback types are not interchangeable.

```tsx
import { Loading } from "solid-js";
import { createPushSource, type PushSubscribe } from "./push-source";
export type { PushSubscribe } from "./push-source";

export function createFeed(
  channel: () => string,
  subscribe: PushSubscribe<string, string>,
) {
  return createPushSource(channel, subscribe);
}

export function ChannelView(props: {
  channel: () => string;
  subscribe: PushSubscribe<string, string>;
}) {
  const message = createFeed(
    () => props.channel(),
    (channel, emit) => props.subscribe(channel, emit),
  );
  return <Loading fallback={<p>Connecting…</p>}><p>{message()}</p></Loading>;
}
```

The helper calls those forwarding callbacks in compute, before suspension.
Passing `props.channel` or `props.subscribe` directly at setup captures a
replaceable function. For a `channel: string` prop, forward `() => props.channel`
instead. Use the supplied service interface in examples; do not substitute an
undeclared global service.
If the helper and view are split into files, import `PushSubscribe` from
`push-source`, or re-export it from the helper as shown. Importing a type into
one module does not export it to its consumers.

### Cancellation protocol

Retain all of these steps when adapting the module:

- Cancel the previous run **before opening** its replacement. A quiet replacement
  may never commit; `onCleanup` alone can leave a visible old subscription active.
- Register that run's `onCleanup(cancel)` synchronously before await/yield.
  Bind it to that connection, not a mutable current-connection variable.
  Owner context is absent after suspension.
- Cancel both unsubscribes and wakes a parked consumer, and is idempotent.
- Drain values arriving during a yield, then check `done`, then await.
  Cancellation can happen during the yield, before a waiter exists. A check only
  at the top of `while (!done)` can enter an unwakeable new wait afterward.
- Solid calls the iterator's `.return()` on disposal, but an async generator
  queues that behind a parked await. `finally` alone cannot close a silent source;
  active cancellation must release the wait first.

Each generator yield publishes a memo value; return ends without emitting.
Render under `Loading`. The supplied adapter serves one consumer and has an
unbounded FIFO buffer; use a bounded queue/backpressure for sustained high rates.

### Owning a WebSocket

When the application already supplies `subscribe`, use it directly as above.
Create a WebSocket only when this helper owns the transport:

```ts
import { createPushSource } from "./push-source";

export function createSocketStream(url: () => string) {
  return createPushSource<string, string>(url, (address, emit) => {
    const ws = new WebSocket(address);
    const listener = (event: MessageEvent) => emit(String(event.data));
    ws.addEventListener("message", listener);
    return () => { ws.removeEventListener("message", listener); ws.close(); };
  });
}
```

Define close/error handling for the application's socket protocol.
