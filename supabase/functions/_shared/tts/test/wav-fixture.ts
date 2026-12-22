// 測試用 WAV 產生器（ARCHITECTURE §4.12.6；ADR-024 實測形狀：RIFF＋fmt＋data＋C2PA 尾端區塊）。
const u32 = (n: number): number[] => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const u16 = (n: number): number[] => [n & 255, (n >>> 8) & 255];
const ascii = (s: string): number[] => Array.from(s, (c) => c.charCodeAt(0));

export type WavOptions = {
  readonly dataBytes?: number;
  readonly declaredData?: number;
  readonly format?: number;
  readonly channels?: number;
  readonly rate?: number;
  readonly bits?: number;
  readonly fmtSize?: number;
  readonly trailer?: number;
  readonly omitData?: boolean;
  readonly omitFmt?: boolean;
  /** 在 fmt 前放一個奇數長度的區塊（測試補齊）。 */
  readonly oddChunkBefore?: boolean;
};

/** 預設：24 kHz／單聲道／16-bit PCM，4,800 B data（100 ms），C2PA 尾端 7,708 B。 */
export function makeWav(o: WavOptions = {}): Uint8Array {
  const dataBytes = o.dataBytes ?? 4800;
  const fmt = [...u16(o.format ?? 1), ...u16(o.channels ?? 1), ...u32(o.rate ?? 24000), ...u32(48000), ...u16(2), ...u16(o.bits ?? 16)];
  const fmtBody = fmt.slice(0, o.fmtSize ?? 16);
  const parts: number[] = [];
  if (o.oddChunkBefore === true) parts.push(...ascii('JUNK'), ...u32(3), 1, 2, 3, 0);
  if (o.omitFmt !== true) parts.push(...ascii('fmt '), ...u32(fmtBody.length), ...fmtBody);
  if (o.omitData !== true) {
    parts.push(...ascii('data'), ...u32(o.declaredData ?? dataBytes));
    parts.push(...new Array<number>(dataBytes).fill(1));
  }
  const trailer = o.trailer ?? 7708;
  if (trailer > 0) parts.push(...ascii('C2PA'), ...u32(trailer), ...new Array<number>(trailer).fill(7));
  const body = [...ascii('WAVE'), ...parts];
  return Uint8Array.from([...ascii('RIFF'), ...u32(body.length), ...body]);
}
