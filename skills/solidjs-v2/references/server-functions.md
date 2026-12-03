# Server functions

Server functions are core Solid functionality. Use the Solid compiler/Vite
integration and mount the runtime handler; a router or SolidStart is optional.

## Directive and trust boundary

```ts
import { respond } from "@solidjs/web";

export async function getUser(id: string) {
  "use server";
  if (typeof id !== "string") throw respond({ error: "bad id" }, { status: 400 });
  return db.users.find(id);
}
```

Function-level `"use server"` registers the inner function for HTTP dispatch and
replaces it with a client reference. Put validation/auth inside that function:
an outer wrapper around the reference affects the caller, not HTTP dispatch.

Module-level `"use server"` registers each export's **evaluated value**. A userland
wrapper exported there is part of the registered server function and runs on
HTTP and direct calls. The client receives bare references; wrappers, schemas,
and server dependencies stay server-side. Exported values must be functions
(runtime registration checks this). Aliases and wrapped/default exports work.

The compiler removes server bodies and unused dependencies from client output.
Validate decoded arguments on the server regardless of TypeScript annotations;
keep any remaining client-used imports suitable for the client bundle.

## Configuration and request scope

```ts
// server entry
import { configureServerFunctionsServer, handleServerFunctionRequest } from "@solidjs/web/server-functions/server";
import { provideRequestEvent } from "@solidjs/web/storage";
import "virtual:solid-server-function-manifest";
configureServerFunctionsServer({ endpoint: "/_server", provideEvent: provideRequestEvent });
// At the matching endpoint:
const response = await handleServerFunctionRequest(request);
```

The conditional `@solidjs/web/server-functions` entry selects client/server;
explicit `/client` and `/server` entries expose one environment's types.
The default endpoint is `/_server`. Handler hooks include `createEvent`,
`provideEvent`, `wrapInvocation`, `transformResult`, `collectFlightData`, `handleNoJS`.
`wrapInvocation` wraps server execution; integrations compose middleware there.
A hand-rolled Node handler needs a request scope provider as above; a framework
can supply its own via `provideEvent`.

Same-origin CSRF checking is enabled by default. Requests missing origin evidence
are rejected unless `allowRequestsWithoutOriginCheck` is explicitly enabled.
Keep this protection; set `csrf: false` only behind an equivalent trusted layer. Argument payloads
are bounded by `bodySizeLimit` (1 MiB default) and `maxArguments` (1000 default).

`getRequestEvent()` from `@solidjs/web` returns `{ request, locals }`;
`getServerFunctionInvocation()` from the server-functions entry exposes `{ id }`.
Direct SSR calls execute in-process under a derived event marked `serverOnly`.
`provideRequestEvent` from `@solidjs/web/storage` establishes AsyncLocalStorage:

```ts
provideRequestEvent({ request, locals: {} }, () => handleServerFunctionRequest(request));
```

Augment locals in a declaration that is itself a module. Any top-level import
(including `import type`) or export supplies that boundary; add `export {}` when
the file otherwise has neither:

```ts
export {};
declare module "@solidjs/web" {
  interface RequestEventLocals { user: { id: string }; }
}
```

A global script-style ambient declaration replaces package types instead.

## Declaration, session, and call options

| Lifetime | API |
|---|---|
| Declaration | `GET(fn)`, `live(fn)`, `broadcast(fn)`, `withMeta(fn, metadata)` |
| Session transport policy | `configureServerFunctionsClient({ prepareRequest })` |
| One invocation | `invoke(fn, { signal, keepalive, priority }, ...args)` |

```ts
import { GET, withMeta, invoke } from "@solidjs/web/server-functions";
export const getUser = withMeta(GET(async (id: string) => {
  "use server";
  return lookupAuthorizedUser(id);
}), { requiresAuth: true });
const user = await invoke(getUser, { signal: abort.signal }, id);
```

`GET` additionally permits GET and keeps POST accepted; an undeclared GET gets
405. Plain client references send POST; GET-wrapped references send GET, with a
POST fallback for oversized argument URLs. `withMeta` shallow-merges metadata and composes with GET in either order.
These wrappers are runtime functions. A function-level `"use server"` transform
preserves the outer wrapper call; wrappers need no special compiler transform.
Read it with `getServerFunctionMetadata(fn)` / `isServerFunction(fn)`: their
registered-symbol brands work across bundles. References expose build-stable
`id` and `url` (forms/raw fetch). Use these APIs for method/metadata inspection;
`.GET`/`.withOptions` are absent.

`prepareRequest(init, { id, meta })` runs before each outgoing call and returns
its `RequestInit`. Compose one hook for rotating credentials and session policy;
use `new Headers(init.headers)` when adding headers to preserve every HeadersInit
shape. Client `fetch(address, init)` can replace the transport.

The call shape is `invoke(fn, options, ...args)`: the options argument is required;
pass `{}` when it has no fields. Its only fields are optional `signal`, `keepalive`,
and `priority` (`high`/`low`/`auto`).
The remaining arguments retain the target function's parameter types and
requiredness: for `getUser(id: string)`, call `invoke(getUser, {}, id)`.
Timeouts compose through `AbortSignal.timeout`/`any`; headers/method belong to
the longer-lived APIs above. For an HTTP call, abort both cancels the HTTP request
and rejects the caller with the signal's reason. In-process server invocation still rejects the caller on abort;
transport hints have no effect there. Integration wrappers must deliberately
forward/adapt the invocation channel to support cancellation of shared work.

`live(fn)` declares a server async iterable as successive snapshots of a query.
It implies `GET`; `live(GET(fn))` is equivalent. First-connect failures reject;
retryable disconnects after connection re-invoke with backoff. Normal completion
does not reconnect. The source must supply current state on each invocation,
though an unchanged first value may be skipped on reconnect. `break` cancels
the request; `invoke`'s signal spans reconnects. Pass
`getRequestEvent()?.request.signal` to the server-side wait/subscription so it
can unwind on disconnect. Live calls are reads outside mutation single-flight.

Use `broadcast(fn)` only if live output is safe to share: viewers with the same
function and arguments can share one source per server process. Gate each caller
in the outer function; do not read per-viewer `locals` or capture outer locals in
the shared answer.

An ordinary server function returning a `ReadableStream<T>` resolves to a
client-side `ReadableStream<T>`, retaining `getReader`, `pipeTo`, and `tee`.
An HTTP round-trip decodes a new client object, not the original server-side
instance. It is that decoded stream which passes through without the abort
wrapper used for other async iterables. To cancel the underlying
call, use `invoke(fn, { signal })` and abort that signal. Cancelling the returned
stream stops reading but does not abort the call. Keep this distinct from
`live(fn)`'s reconnecting snapshot protocol.

## Responses and errors

Import from `@solidjs/web`:

- `respond<T>(value, init?): T`: typed as the value callers receive. At
  runtime it creates a branded `ResponseEnvelope`, a real `Response`
  containing the in-memory value and HTTP metadata. Scripted and in-process
  server-function calls unwrap the value; raw HTTP can read a JSON body for
  JSON-safe values.
- `redirect(url, init?)`: ordinary `Response` with Location (302 default).
- `reload(init?)`: ordinary empty-body `Response` carrying revalidation metadata.
- `init.revalidate`: a string or string array of integration-defined cache keys.
  Omit it for the integration's default policy; `[]` or `""` explicitly revalidates
  nothing. Those empty declarations send `X-Revalidate: ,`, not an empty header
  value that an intermediary can drop. `REVALIDATE_ALL` (`"*"`) explicitly selects
  everything. Both constants come from `@solidjs/web`; `REVALIDATE_HEADER` is
  `"X-Revalidate"`.
- `isResponseEnvelope(value)`: checks the registered `Symbol.for` envelope brand
  across bundles; `instanceof ResponseEnvelope` cannot do that. It recognizes
  `respond`'s envelope, not the ordinary Responses from `redirect`/`reload`.

Production builds sanitize ordinary thrown errors to `Error("Internal Server Error")`,
without the original message, stack or own properties; dev builds preserve originals
(build condition selects this policy, not `NODE_ENV`).
Return/throw a response envelope for intentional client-facing outcomes, or use
`markSafeError(error)` and `isSafeError` for explicitly safe errors.
Thrown Response/ResponseEnvelope control flow retains its meaning.

## Encoding and integration hooks

Default argument lists are JSON-safe (finite numbers, strings, booleans, null,
arrays, plain objects), with a single native body such as FormData/File/Blob
also supported. Rich values (Date/Map/Set, typed arrays, cycles, undefined,
non-finite numbers, instances) require:

```ts
import { enableRichArguments } from "@solidjs/web/server-functions/rich-args";
enableRichArguments();
```

This installs `serializeArgs`; configuring `codec` alone supplies no rich
argument encoder. Custom wire integrations can provide `serializeArgs` directly.

Client `responseHandler.capture` synchronously captures call-site context;
`responseHandler.handle(response, { id, meta, args, context })` sees the response
before decoding. A non-undefined return becomes the result.
`decodeResponsePayload(response)` returns `{ value, flightData? }`.
Server `transformResult` handles transport outcomes; `transformDirectResult`
handles in-process ones. Per-request `transformResult` overrides server config.

## Single-flight

Register client `subscribeFlightData(id, (data, { response }) => ...)` and
server `registerFlightDataSource(id, (event, outcome) => ...)` from the client
and server entries respectively. Each returns unsubscribe. The unnamed client
overload `subscribeFlightData(consumer)` pairs with `collectFlightData` and
uses reserved id `"true"`.

A non-read call made inside an action asks for the registered source IDs via
`X-Single-Flight`. POST outside an action does not trigger default revalidation;
explicit redirect/revalidation metadata can still reach consumers. GET/live
reads stay plain. The response folds data under `{ value, data: { [id]: slice } }`;
each consumer gets its own slice and is awaited before the result returns.
Metadata or a successful action with nothing folded can notify consumers with
`undefined` data. `X-Revalidate` keys are interpreted by the integration; core
does not match them to consumer registration IDs.

`ServerFunctionOutcome` provides `id`, `value`, optional `response`, `request`,
`thrown`, `targetUrl`, `revalidateKeys`, `foldedHeaders`. Target URL is the same-origin
Location or referring page (absent for unusable/cross-origin targets); revalidation
keys are split: `undefined` means no declaration, `[]` an explicit empty one,
`["*"]` everything, otherwise the named keys. Preserve these distinctions in
collectors. Folded headers apply mutation Set-Cookie effects for follow-up reads.
Server `foldSetCookies(headers, setCookies)` exposes this nonmutating cookie fold.

## No-JS forms and flash

Use the reference's `.url` as a form action. The address and body format select
the protocol.
The default no-JS path matches an untagged form POST to the bare address, with
`Sec-Fetch-Mode` absent or `navigate`. A raw HTTP caller can match this too:
"direct HTTP" alone does not select a different protocol. A non-navigation
fetch mode on that same untagged form POST is rejected with 400. Scripted calls
use the data address; explicit `X-Server-Function-Format` body tags also bypass
form detection. These calls retain their response protocol.
`createNoJSHandler` redirects ordinary outcomes with 303 to the
referer, falling back to configured base or `/`:

- Ordinary non-Response outcomes, including `0`, `false`, `""`, and `null`, are
  eligible for one-shot flash replay. `undefined` redirects without a flash.
- Response outcomes retain headers and a valid redirect status/Location;
  without Location they redirect back. They are outside flash serialization.

Resolve the flash secret in order: deployment secret, then bundler-injected
fallback, then no flash if neither exists. Use a deployment-wide high-entropy
secret (at least 32 random bytes); every serving instance needs the same one.
Flash is AES-GCM encrypted. With neither secret the redirect still succeeds,
but the outcome is withheld. Invalid/tampered
cookies decode as no flash. Cookies use SameSite=Lax and Max-Age=60.

| Import location | Flash APIs |
|---|---|
| `@solidjs/web/server-functions` (isomorphic) | `FLASH_COOKIE`, `hasFlashCookie`, `clearFlashCookie` |
| `@solidjs/web/server-functions/server` | async `encodeFlashCookie`, async `decodeFlashCookie`, `createNoJSHandler` |

```ts
import { decodeFlashCookie } from "@solidjs/web/server-functions/server";
import { hasFlashCookie, clearFlashCookie } from "@solidjs/web/server-functions";
const cookie = request.headers.get("cookie");
const submission = await decodeFlashCookie(cookie);
if (hasFlashCookie(cookie)) response.headers.append("Set-Cookie", clearFlashCookie());
```

Clear flash on the next render even when decode fails. The payload
has a roughly 4 KB ceiling: FormData/URLSearchParams become pairs, files are dropped,
and oversized outcomes may degrade to `truncated: true`; render that as a bounded
status instead of replaying the full result.

Use a custom `handleNoJS` for application-specific form handling. Per-request overrides take priority;
server config `handleNoJS: null` disables the convention and uses serialized responses.
