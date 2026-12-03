// AudioWorklet 處理器（T-029 決定 2）：只把輸入第 0 聲道複製成新的 Float32Array 傳給主執行緒，不做任何運算。
// 這個檔跑在 AudioWorkletGlobalScope，沒有 DOM 的型別，所以自己宣告需要的部分。

type Port = { postMessage(message: unknown): void };
declare class AudioWorkletProcessor {
  readonly port: Port;
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;

export const PCM_CAPTURE_NAME = 'pcm-capture';

class PcmCapture extends AudioWorkletProcessor {
  process(inputs: readonly (readonly Float32Array[])[]): boolean {
    const channel = inputs[0]?.[0];
    if (channel !== undefined && channel.length > 0) this.port.postMessage(channel.slice());
    return true;
  }
}

registerProcessor(PCM_CAPTURE_NAME, PcmCapture);
