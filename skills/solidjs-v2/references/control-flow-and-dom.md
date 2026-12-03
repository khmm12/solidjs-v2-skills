# Control flow and DOM

Control-flow components and `dynamicComponent` come from `solid-js`; `render`,
`hydrate`, `Portal`, and `dynamic` come from `@solidjs/web`.

## Lists

JSX tracks its expressions: render a changing value as `<span>{label()}</span>`.
Native element children take renderable values, not functions. Render callbacks
are a separate component contract: `For` takes `{item => <Row item={item} />}`.

| `For` mode | Item | Index |
|---|---|---|
| default / `keyed={true}` (identity) | raw value | accessor |
| `keyed={false}` (position) | accessor | number |
| `keyed={row => row.id}` (custom key) | accessor | accessor |

```tsx
import { For } from "solid-js";

function Lists(props: { rows: readonly { id: string; name: string }[] }) {
  return <>
    <ul><For each={props.rows}>{(row, i) => <li>{i()}: {row.name}</li>}</For></ul>
    <ul><For each={props.rows} keyed={false}>{(row, i) => <li>{i}: {row().name}</li>}</For></ul>
    <ul><For each={props.rows} keyed={row => row.id}>{(row, i) => <li>{i()}: {row().name}</li>}</For></ul>
  </>;
}
```

`each` takes an array value: `each={rows()}` for a signal/memo accessor,
`each={rows}` for a store array. Check the collection's declared type; the
keying mode changes callback arguments, not the type of `each`.

Use a literal boolean or key function so the callback type stays definite.
Read accessors in JSX/memos/effect compute: the callback body is an owned setup
scope, and a top-level capture freezes the value. List identity comes from
`For`'s keying mode, rather than React's per-element `key` prop.

`Repeat` renders stable numeric slots without array diffing:

```tsx
<Repeat count={store.items.length} from={start()} fallback={<Empty />}>
  {i => <Row name={store.items[i].name} />}
</Repeat>
```

Its index is a plain number; store field reads supply reactivity.

## Conditional branches and boundaries

```tsx
<Show when={user()} fallback={<Login />}>{u => <Profile user={u()} />}</Show>
<Show when={user()} keyed>{u => <Profile user={u} />}</Show>
<Switch fallback={<Missing />}>
  <Match when={detail()} keyed>{d => <Detail data={d} />}</Match>
</Switch>
```

`Show`/`Match` function children receive a narrowed accessor by default, or the
raw narrowed value in keyed mode. Read through JSX/compute, as with lists.
`Loading` owns initial readiness; `Errored` owns errors with `(errorAccessor,
reset)` fallback. Read [async and actions](async-and-actions.md) for pending rules.

### Reveal

`Reveal` coordinates its direct boundary slots:

- `order="sequential"` (default): DOM order; `collapsed` hides later fallbacks.
- `order="together"`: release the group together.
- `order="natural"`: children settle independently.

Each `Loading`/`Errored` boundary severs ancestor coordination for its subtree.
Nested boundaries stay local; content streamed into a held slot queues until
that slot is released. A nested `Reveal` is one composite slot in a sequential/
together parent, then follows its own order. A natural parent activates nested
composites immediately. SSR `together`/`collapsed` use `renderToStream`;
synchronous `renderToString` supports natural and uncollapsed sequential.

## Dynamic and lazy components

```tsx
import { dynamic } from "@solidjs/web";

const Active = dynamic(() => editing() ? Editor : Viewer);
<Active value={value()} />
```

The factory returns a stable component and accepts a reactive source. Use
`dynamic` if the source can return native tags. For component-only sources,
including server components, prefer `dynamicComponent` from `solid-js`: it
does not retain the native tag renderer. `<Dynamic component={...}>` still
works but is deprecated. Imperative construction passes the returned component
to `createComponent(factoryResult, props)`.

### SSR shell timing

- Pending `dynamic()` under `Loading` emits the boundary fallback in the shell;
  its resolved component streams later.
- `dynamic(source, { deferStream: true })` holds the first shell until its source
  settles. The client ignores that option.
- A pending `lazy()` module always holds an open shell: its code must run to
  discover more async work. Async data found by that code still belongs to its
  nearest boundary. A lazy mounted after shell flush streams normally.
- An unbounded pending root hole holds the shell until content can render inline.

### Lazy hydration identity

```tsx
const About = lazy(() => import("./About"));
const Settings = lazy(() => import("./pages"), { export: "Settings" });
const moduleRef: string | undefined = About.moduleUrl;
```

`lazy(loader, options?, moduleUrl?)` comes from `solid-js`. Keep `options.export`
a call-site literal. The bundler normally supplies the third argument.
Hydration matches preloaded modules by positional hydration id, including
`import.meta.glob` callsites without that argument.

On the server, a missing callsite URL waits for the import and uses the module's
injected `$$moduleUrl` for deferred asset registration; `Lazy.moduleUrl` itself
remains undefined, even after that import resolves.
If both identities are absent, SSR renders and warns about late client loading.
A supplied callsite URL makes the `Lazy.moduleUrl` getter resolve through the
request asset manifest and register modulepreload on access; without that
callsite URL the getter does neither. Outside a request or on a manifest miss
it returns the supplied raw specifier.
`NoHydration` still renders lazy content; reading its resolved URL can preload
code for separately mounted islands.

## Attributes, classes, events

Use lowercase HTML attributes (`tabindex`, `readonly`) and camelCase handlers
(`onClick`). Boolean attributes use presence/absence. Stateful properties retain
platform forms: `value`, `defaultValue`, `checked`, `defaultChecked`, `selected`,
`defaultSelected`, `muted`, `defaultMuted`. Use defaults for initial field state.

ARIA true/false states are strings, not HTML boolean attributes:
`aria-pressed={selected() ? "true" : "false"}`. Boolean `false` removes the
attribute; the string `"false"` exposes an explicit false state. JSX types
reject boolean `true` for these enumerated ARIA attributes.

MathML true/false attributes (`displaystyle`, `stretchy`, `fence`, `largeop`,
`movablelimits`, `separator`, `symmetric`, `accent`, `accentunder`) likewise use
strings for explicit states. **Literal `{false}` is also accepted by the
published typings**: it is an attribute-removal value, not MathML's false state.
Do not extend the rejection of a general `boolean` expression to literal `false`.

| MathML JSX | Typechecks? | Result |
|---|---|---|
| `stretchy="false"` | Yes | Explicit MathML false state |
| `stretchy={false}` | Yes | Removes the attribute |
| `stretchy={flag() ? "true" : "false"}` | Yes | Reactive explicit state |
| `stretchy={flag()}` with `flag(): boolean` | No | May produce the disallowed value `true` |
| `stretchy={true}`, bare `stretchy`, or `stretchy=""` | No | Not a valid explicit state |

```tsx
import { createSignal } from "solid-js";

export function Formula() {
  const [expanded, setExpanded] = createSignal(false);
  return <>
    <button onClick={() => setExpanded(value => !value)}>Toggle display style</button>
    <math displaystyle={expanded() ? "true" : "false"}>
      <mrow><mo stretchy="false">(</mo><mi>x</mi><mo stretchy="false">)</mo></mrow>
    </math>
  </>;
}
```

```tsx
<div class={["card", props.class, { active: active() }]} />
<button onClick={event => (enabled() ? save : explain)(event)}>Save</button>
```

Class accepts strings, arrays, and objects. Event binding expressions are evaluated
once; put changing decisions inside a stable callback. Spread props reapply changed
handlers, which is a separate binding path.

Lowercase `onclick` is an attribute, not a listener; use `onClick`. On native
elements, the compiler rejects legacy `on:`, `oncapture:`, `attr:`, `bool:`,
`use:`, and `classList` syntax.

Delegated listeners belong to render containers, including ShadowRoots; root
disposal removes them. Portal events bubble through the logical tree.
Native listener options belong in ref setup, with cleanup where its lifetime
requires removal (especially shared/external nodes).

### Editable inputs

For editable text, bind `value` to a draft updated on `onInput`. Commit
separately (e.g. on submit). Binding only the saved value can overwrite text on
a binding rerun, including one caused by a sibling binding in the same
compiled template. If the field does not need reactive state, use
`defaultValue` and read the form at submit instead.

Solid does not reassert a value when a setter receives the same value. Write
back to the element in the input handler when rejecting or normalizing an edit:

```tsx
import { createSignal } from "solid-js";

function Digits() {
  const [digits, setDigits] = createSignal("");
  return <input inputmode="numeric" value={digits()} onInput={event => {
    const next = event.currentTarget.value.replace(/\D/g, "");
    event.currentTarget.value = next;
    setDigits(next);
  }} />;
}
```

## Refs and directives

Use callbacks, callback arrays (nesting allowed), or a factory returning a callback:

```ts
function titleDirective(source: () => string) {
  let node: HTMLElement | undefined;
  createEffect(source, title => { if (node) node.title = title; });
  return (el: HTMLElement) => { node = el; el.title = source(); };
}
```

Create reactive work in the factory's owned setup; apply DOM work in the returned
ref. Compose `ref={[el => { node = el; }, autofocus]}`; bare local assignment is
compiled only for a single `ref={node}`. See [TypeScript setup](typescript-setup.md)
for `JSX.Ref` and `applyRef`, and [reactivity](reactivity.md) for measurement timing.

A ref callback is imperative, like an event handler or effect apply callback.
It opens no dev strict-read scope. When its source is refetching, it can read the
committed on-screen value without `NotReadyError` or strict-read diagnostics.
With no committed value yet, the read throws `NotReadyError`, but still emits no
`STRICT_READ_UNTRACKED` or `PENDING_ASYNC_UNTRACKED_READ` diagnostic. A ref read
does not subscribe the callback; put reactive updates in a pre-created
computation rather than expecting the ref to rerun.

`claimElementTree(root)` is renderer infrastructure for frames/routers/adopted
SSR ranges. It sweep-claims `a[href]` and `form[action]` descendants when DOM arrives
without compiled creation code; server export is a no-op. App code uses normal refs.

## Render and Portal

`render`/`hydrate` come from `@solidjs/web`; dispose via the returned root disposer.
`renderToString` is synchronous. For settled async HTML, use
`await renderToStream(code, options)` (`PromiseLike<string>`). Consume once through
await, `.pipe`, `.pipeTo`, or `.readable`; mixed consumers throw.
`renderToStringAsync` is absent from the published exports.

```tsx
import { renderToStream } from "@solidjs/web";
const html: string = await renderToStream(() => <App />);
// Separate render, retained without awaiting so it can stream:
const stream = renderToStream(() => <App />);
await stream.pipeTo(writable);
```

`writable` is the destination `WritableStream`. Awaiting the first render returns
a string; awaiting `pipeTo` waits for the second render's delivery. Each render
has exactly one consumer.

`Portal` is client-only: SSR skips its children, async work, and serialization.
Its optional `mount` accepts an `Element` or a `ShadowRoot`, without a cast.
Hydration renders the children fresh after settle. Hoist server-required reads
above it and put a local `Loading` inside for client-started data:

```tsx
<Portal mount={modalRoot}>
  <Loading fallback={<Spinner />}><Dialog /></Loading>
</Portal>
```

Already initialized ancestor boundaries observe this late work as ordinary
pending, without returning to initial fallback. A portal is not an isolation
barrier for ancestor pending; its local boundary provides the initial fallback.
