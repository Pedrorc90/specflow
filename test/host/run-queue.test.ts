import { describe, expect, it } from 'vitest';
import { RunQueue, type RunRef } from '../../src/host/run-queue.js';

const ref = (repoId: string, runId: string): RunRef => ({ repoId, runId });
const tick = () => new Promise((r) => setTimeout(r, 0));

function setup(max = 2) {
  const order: string[] = [];
  const finish = new Map<string, () => void>();
  const queue = new RunQueue({
    max,
    execute: ({ runId }) => {
      order.push(runId);
      return new Promise<void>((resolve) => finish.set(runId, resolve));
    },
  });
  return { queue, order, done: async (id: string) => (finish.get(id)!(), await tick()) };
}

describe('RunQueue', () => {
  it('runs one per repo: the second waits, without blocking other repos', async () => {
    const { queue, order, done } = setup();
    for (const r of [ref('a', 'a1'), ref('a', 'a2'), ref('b', 'b1')]) queue.enqueue(r);
    expect(order).toEqual(['a1', 'b1']);
    expect(queue.stateOf(ref('a', 'a2'))).toEqual({ state: 'queued', position: 1 });
    await done('a1');
    expect(order).toEqual(['a1', 'b1', 'a2']);
  });

  it('never exceeds the global maximum', async () => {
    const { queue, order, done } = setup(2);
    for (const r of ['a', 'b', 'c']) queue.enqueue(ref(r, `${r}1`));
    expect(order).toEqual(['a1', 'b1']);
    await done('b1');
    expect(order).toEqual(['a1', 'b1', 'c1']);
  });

  it('gives another turn to a run re-queued while its step is returning', async () => {
    const { queue, order, done } = setup();
    queue.enqueue(ref('a', 'a1'));
    queue.enqueue(ref('a', 'a1'));
    queue.enqueue(ref('a', 'a1')); // already waiting: not duplicated
    await done('a1');
    expect(order).toEqual(['a1', 'a1']);
    await done('a1');
    expect(queue.counts()).toEqual({ executing: 0, queued: 0 });
  });

  it('a failing run frees its slot', async () => {
    const errors: string[] = [];
    const queue = new RunQueue({ max: 1, execute: async () => Promise.reject(new Error('boom')), onError: (_, e) => errors.push(e.message) });
    queue.enqueue(ref('a', 'a1'));
    queue.enqueue(ref('b', 'b1'));
    await tick();
    expect(errors).toEqual(['boom', 'boom']);
    expect(queue.counts()).toEqual({ executing: 0, queued: 0 });
  });

  it('serializes the changes of a repo and survives a failed one', async () => {
    const { queue } = setup();
    const log: string[] = [];
    const slow = queue.prepare('a', async () => {
      await tick();
      log.push('slow');
      throw new Error('no');
    });
    const next = queue.prepare('a', async () => log.push('next'));
    expect(queue.isPreparing('a')).toBe(true);
    await expect(slow).rejects.toThrow('no');
    await next;
    expect(log).toEqual(['slow', 'next']);
    await tick();
    expect(queue.isPreparing('a')).toBe(false);
  });
});
