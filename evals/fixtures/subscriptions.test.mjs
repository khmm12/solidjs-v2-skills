import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createMemo, createRenderEffect, createRoot, createSignal, createStore, flush, from,
} from 'solid-js';
import { createPushSource, subscribeToAsyncIterable } from './stream-helpers.mjs';

const settle = async () => {
  for (let i = 0; i < 6; i++) {
    await new Promise(resolve => setImmediate(resolve));
    flush();
  }
};

function channelService(initialChannel) {
  const active = new Set();
  const emitters = new Map();
  const closed = [];
  let peak = 0;
  return {
    active, emitters, closed,
    get peak() { return peak; },
    subscribe(channel, emit) {
      active.add(channel);
      peak = Math.max(peak, active.size);
      emitters.set(channel, emit);
      if (channel === initialChannel) emit(`${channel}:initial`);
      return () => { closed.push(channel); active.delete(channel); };
    },
  };
}

for (const mode of ['buffered', 'latest']) {
  test(`${mode}: detach a visible subscription before opening a quiet replacement`, async () => {
    const service = channelService('old');
    let seen;
    const state = createRoot(dispose => {
      const [channel, setChannel] = createSignal('old');
      const message = mode === 'buffered'
        ? createPushSource(channel, (key, emit) => service.subscribe(key, emit))
        : createMemo(() => {
          const key = channel();
          return from(emit => service.subscribe(key, emit));
        });
      createRenderEffect(message, value => { seen = value; });
      return { dispose, setChannel };
    });
    flush();
    await settle();
    assert.equal(seen, 'old:initial');
    state.setChannel('quiet');
    flush();
    await settle();
    assert.deepEqual([...service.active], ['quiet']);
    assert.deepEqual(service.closed, ['old']);
    assert.equal(service.peak, 1);
    service.emitters.get('old')('stale');
    service.emitters.get('quiet')('new');
    await settle();
    assert.equal(seen, 'new');
    state.dispose();
    await settle();
    assert.equal(service.active.size, 0);
    assert.deepEqual(service.closed, ['old', 'quiet']);
  });

  test(`${mode}: replace and dispose sources that have never emitted`, async () => {
    const service = channelService();
    const state = createRoot(dispose => {
      const [channel, setChannel] = createSignal('silent');
      const message = mode === 'buffered'
        ? createPushSource(channel, (key, emit) => service.subscribe(key, emit))
        : createMemo(() => {
          const key = channel();
          return from(emit => service.subscribe(key, emit));
        });
      createRenderEffect(message, () => {});
      return { dispose, setChannel };
    });
    flush();
    state.setChannel('replacement');
    flush();
    await settle();
    assert.deepEqual([...service.active], ['replacement']);
    assert.deepEqual(service.closed, ['silent']);
    state.dispose();
    await settle();
    assert.equal(service.active.size, 0);
    assert.deepEqual(service.closed, ['silent', 'replacement']);
    assert.equal(service.peak, 1);
  });

  test(`${mode}: replace accessor and subscribe props without capturing their setup values`, async () => {
    const first = channelService('old');
    const second = channelService();
    let seen;
    const state = createRoot(dispose => {
      const [props, setProps] = createStore({
        channel: () => 'old',
        subscribe: (key, emit) => first.subscribe(key, emit),
      });
      const message = mode === 'buffered'
        ? createPushSource(() => props.channel(), (key, emit) => props.subscribe(key, emit))
        : createMemo(() => {
          const key = props.channel();
          const subscribe = props.subscribe;
          return from(emit => subscribe(key, emit));
        });
      createRenderEffect(message, value => { seen = value; });
      return { dispose, setProps };
    });
    flush();
    await settle();
    assert.equal(seen, 'old:initial');
    state.setProps(props => { props.channel = () => 'quiet'; });
    flush();
    await settle();
    assert.deepEqual([...first.active], ['quiet']);
    state.setProps(props => {
      props.subscribe = (key, emit) => {
        assert.equal(first.active.size, 0, 'old service closes before its replacement opens');
        return second.subscribe(key, emit);
      };
    });
    flush();
    await settle();
    assert.equal(first.active.size, 0);
    assert.deepEqual([...second.active], ['quiet']);
    second.emitters.get('quiet')('from-new-service');
    await settle();
    assert.equal(seen, 'from-new-service');
    state.dispose();
    await settle();
    assert.equal(second.active.size, 0);
    assert.deepEqual(first.closed, ['old', 'quiet']);
  });
}

test('buffered: cancel releases a parked pull and unsubscribes once', { timeout: 1000 }, async () => {
  let closed = 0;
  const bridge = subscribeToAsyncIterable(() => () => { closed++; });
  const iterator = bridge.iterable[Symbol.asyncIterator]();
  const pending = iterator.next();
  bridge.cancel();
  bridge.cancel();
  assert.deepEqual(await pending, { done: true, value: undefined });
  assert.equal(closed, 1);
});

test('buffered: after cancellation during yield, finish before creating another wait', { timeout: 1000 }, async () => {
  let emit;
  let closed = 0;
  const bridge = subscribeToAsyncIterable(next => {
    emit = next;
    return () => { closed++; };
  });
  emit(1);
  const iterator = bridge.iterable[Symbol.asyncIterator]();
  assert.deepEqual(await iterator.next(), { done: false, value: 1 });
  bridge.cancel();
  assert.deepEqual(await iterator.next(), { done: true, value: undefined });
  assert.equal(closed, 1);
});

test('buffered: drain messages arriving during yield, including the final buffered value', { timeout: 1000 }, async () => {
  let emit;
  const bridge = subscribeToAsyncIterable(next => { emit = next; return () => {}; });
  const iterator = bridge.iterable[Symbol.asyncIterator]();
  emit(1);
  assert.equal((await iterator.next()).value, 1);
  emit(2);
  emit(3);
  assert.equal((await iterator.next()).value, 2);
  bridge.cancel();
  assert.equal((await iterator.next()).value, 3);
  assert.deepEqual(await iterator.next(), { done: true, value: undefined });
});

test('latest: coalesce a pending subscription burst without dropping AsyncIterable yields', async () => {
  let emit;
  const iterator = from(next => { emit = next; })[Symbol.asyncIterator]();
  const pending = iterator.next();
  emit(1); emit(2); emit(3);
  assert.deepEqual(await pending, { done: false, value: 3 });
  await iterator.return();
  const seen = [];
  for await (const value of from((async function* () { yield 1; yield 2; yield 3; })())) seen.push(value);
  assert.deepEqual(seen, [1, 2, 3]);
});
