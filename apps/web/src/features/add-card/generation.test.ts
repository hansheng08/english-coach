import { describe, expect, it, vi } from 'vitest';
import { makeTestApiClient } from '../../api/test/fakes';
import { finishState, reduceEvent, startGeneration } from './generation';
import type { GenState } from './generation';
import { controlledStream, EV_CHUNK, EV_DONE, EV_EXAMPLE, EV_QUOTA, EV_SYNONYMS, EV_TIMEOUT } from './test/stream';

const WAITING: GenState = { kind: 'waiting' };

describe('reduceEvent / finishState', () => {
  it('(AC-T34-5) (TC-7) chunk → streaming, example and synonyms fill the draft, done → ready', () => {
    let s = reduceEvent(WAITING, EV_CHUNK);
    expect(s).toEqual({ kind: 'streaming', draft: { chunk: 'ramp up', meaningZh: '加速上手' } });
    s = reduceEvent(s, EV_EXAMPLE);
    s = reduceEvent(s, EV_SYNONYMS);
    s = reduceEvent(s, EV_DONE);
    expect(s.kind).toBe('ready');
    expect(s.kind === 'ready' && s.draft.exampleZh).toBe('這個衝刺我們要快速上手。');
  });

  it('(AC-T34-6) (TC-8) an error before any chunk is failed; after the chunk it is partial and keeps the draft', () => {
    expect(reduceEvent(WAITING, EV_QUOTA).kind).toBe('failed');
    const partial = reduceEvent(reduceEvent(WAITING, EV_CHUNK), EV_TIMEOUT);
    expect(partial.kind).toBe('partial');
    expect(partial.kind === 'partial' && partial.draft.chunk).toBe('ramp up');
  });

  it('(AC-T34-6) (TC-8) done without all fields is partial, not ready; later events never change a final state', () => {
    const early = reduceEvent(reduceEvent(WAITING, EV_CHUNK), EV_DONE);
    expect(early.kind).toBe('partial');
    expect(reduceEvent(early, EV_EXAMPLE)).toBe(early);
  });

  it('(AC-T34-6) (TC-8) a stream that ends without done or error is partial with a chunk and failed without', () => {
    expect(finishState(reduceEvent(WAITING, EV_CHUNK)).kind).toBe('partial');
    expect(finishState(WAITING).kind).toBe('failed');
  });
});

describe('startGeneration', () => {
  it('(AC-T34-8) (TC-10) reads the stream, notifies subscribers, and abort stops notifications and aborts the request', async () => {
    const held: { stream: ReturnType<typeof controlledStream> | null; signal: AbortSignal | null } = { stream: null, signal: null };
    const client = makeTestApiClient({
      generateCard: (_input, signal) => {
        held.signal = signal;
        held.stream = controlledStream(signal);
        return held.stream.iterable;
      },
    });
    const g = startGeneration(client, 'ramp up');
    const states: string[] = [];
    g.subscribe((s) => states.push(s.kind));
    held.stream?.push(EV_CHUNK);
    await vi.waitFor(() => {
      expect(g.state().kind).toBe('streaming');
    });
    g.abort();
    held.stream?.push(EV_EXAMPLE);
    await Promise.resolve();
    expect(states).toEqual(['streaming']);
    expect(g.state().kind).toBe('streaming');
    expect(held.signal?.aborted).toBe(true);
  });

  it('(AC-T34-1) (TC-7) a generation that finished before anyone subscribed still reports its final state', async () => {
    const client = makeTestApiClient({
      generateCard: (_input, signal) => {
        const c = controlledStream(signal);
        [EV_CHUNK, EV_EXAMPLE, EV_SYNONYMS, EV_DONE].forEach((e) => {
          c.push(e);
        });
        return c.iterable;
      },
    });
    const g = startGeneration(client, 'ramp up');
    await vi.waitFor(() => {
      expect(g.state().kind).toBe('ready');
    });
  });
});
