import type { FfprobeOutput } from './types.js';

export class FfprobeParseError extends Error {
  override name = 'FfprobeParseError';
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Parses and structurally checks `ffprobe -print_format json -show_streams -show_format` output.
 * Accepts a JSON string, Buffer or an already-parsed object. Never spawns FFprobe.
 */
export function parseFfprobe(input: unknown): FfprobeOutput {
  let data: unknown = input;
  if (typeof input === 'string' || input instanceof Uint8Array) {
    const text = typeof input === 'string' ? input : new TextDecoder().decode(input);
    try {
      data = JSON.parse(text);
    } catch (e) {
      throw new FfprobeParseError(`invalid JSON: ${(e as Error).message}`);
    }
  }
  if (!isObj(data)) throw new FfprobeParseError('FFprobe output must be a JSON object');
  if (!Array.isArray(data.streams)) throw new FfprobeParseError('missing "streams" array (run ffprobe with -show_streams)');
  data.streams.forEach((s, i) => {
    if (!isObj(s)) throw new FfprobeParseError(`streams[${i}] is not an object`);
    if (typeof s.index !== 'number') throw new FfprobeParseError(`streams[${i}].index must be a number`);
    if (s.codec_type !== undefined && typeof s.codec_type !== 'string')
      throw new FfprobeParseError(`streams[${i}].codec_type must be a string`);
  });
  if (data.format !== undefined && !isObj(data.format)) throw new FfprobeParseError('"format" must be an object');
  return data as unknown as FfprobeOutput;
}
