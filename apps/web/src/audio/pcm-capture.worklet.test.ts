import { afterEach, describe, expect, it, vi } from 'vitest';

type Processor = { readonly port: { postMessage(m: unknown): void }; process(inputs: Float32Array[][]): boolean };
type Ctor = new () => Processor;

async function load(): Promise<{ name: string; processor: Processor; posted: unknown[] }> {
  vi.resetModules();
  const posted: unknown[] = [];
  const registered: { name: string; ctor: Ctor | null } = { name: '', ctor: null };
  class FakeBase {
    readonly port = { postMessage: (m: unknown): void => void posted.push(m) };
  }
  vi.stubGlobal('AudioWorkletProcessor', FakeBase);
  vi.stubGlobal('registerProcessor', (name: string, ctor: Ctor): void => {
    registered.name = name;
    registered.ctor = ctor;
  });
  await import('./pcm-capture.worklet');
  if (registered.ctor === null) throw new Error('processor was not registered');
  return { name: registered.name, processor: new registered.ctor(), posted };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('pcm-capture worklet', () => {
  it('(AC-T29-5) (TC-12) registers as pcm-capture and posts a copy of channel 0', async () => {
    const { name, processor, posted } = await load();
    expect(name).toBe('pcm-capture');
    const left = Float32Array.from([0.1, 0.2, 0.3]);
    const right = Float32Array.from([9, 9, 9]);
    expect(processor.process([[left, right]])).toBe(true);
    expect(posted).toHaveLength(1);
    const sent = posted[0];
    expect(sent).toBeInstanceOf(Float32Array);
    expect(sent).not.toBe(left);
    expect([...(sent as Float32Array)]).toEqual([...left]);
    left[0] = 5;
    expect((sent as Float32Array)[0]).toBeCloseTo(0.1, 5);
  });

  it('(AC-T29-5) (TC-13) no input or no channel posts nothing and keeps running', async () => {
    const { processor, posted } = await load();
    expect(processor.process([])).toBe(true);
    expect(processor.process([[]])).toBe(true);
    expect(processor.process([[new Float32Array(0)]])).toBe(true);
    expect(posted).toHaveLength(0);
  });
});
