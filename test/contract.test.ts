import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FfprobeParseError, parseFfprobe, parseRational, validate, type FfprobeOutput, type MediaContract } from '../src/index.js';
import { main } from '../src/cli.js';

const fixture = (n: string) => readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url), 'utf8');
const muxed = () => parseFfprobe(fixture('muxed'));
const codes = (c: MediaContract, p: FfprobeOutput = muxed()) => validate(p, c).findings.map((f) => f.code);

const delivery: MediaContract = {
  container: { formatName: 'mp4', duration: { equals: 2, tolerance: 0.01 } },
  streamCounts: { video: 1, audio: { min: 2 }, subtitle: { min: 1, max: 1 } },
  video: [{ codec: 'h264', profile: ['High', 'Main'], width: 1920, height: 1080, pixFmt: 'yuv420p', frameRate: '30000/1001', constantFrameRate: true, displayAspectRatio: '16:9' }],
  audio: [
    { name: 'english', select: { language: 'eng' }, codec: 'aac', channels: 2, sampleRate: 48000, disposition: { default: true } },
    { name: 'hindi', select: { language: 'hin' }, codec: 'aac', disposition: { default: false } },
  ],
  subtitles: [{ select: { language: 'eng' }, codec: 'mov_text', disposition: { default: true, forced: false } }],
  maxStreamDurationDrift: 0.05,
  uniqueLanguages: ['audio', 'subtitle'],
};

describe('rational', () => {
  it('parses and reduces exact rationals', () => {
    expect(parseRational('60000/2002')).toEqual({ num: 30000n, den: 1001n });
    expect(parseRational(25)).toEqual({ num: 25n, den: 1n });
    expect(parseRational('16:9')).toEqual({ num: 16n, den: 9n });
  });
  it('rejects unknown and lossy values', () => {
    expect(parseRational('0/0')).toBeUndefined();
    expect(parseRational('29.97')).toBeUndefined();
    expect(parseRational(-1)).toBeUndefined();
  });
});

describe('parseFfprobe', () => {
  it('accepts strings, buffers and objects', () => {
    expect(parseFfprobe(fixture('muxed')).streams).toHaveLength(4);
    expect(parseFfprobe(Buffer.from(fixture('video'))).streams[0]?.codec_name).toBe('vp9');
    expect(parseFfprobe({ streams: [] }).streams).toEqual([]);
  });
  it('rejects malformed output', () => {
    expect(() => parseFfprobe('{')).toThrow(FfprobeParseError);
    expect(() => parseFfprobe({ format: {} })).toThrow(/show_streams/);
    expect(() => parseFfprobe({ streams: [{}] })).toThrow(/index/);
    expect(() => parseFfprobe([])).toThrow(/object/);
  });
});

describe('validate', () => {
  it('passes a satisfied delivery contract', () => {
    expect(validate(muxed(), delivery)).toEqual({ ok: true, findings: [] });
  });

  it('compares frame rates exactly, never via floats', () => {
    expect(codes({ video: [{ frameRate: '30/1' }] })).toEqual(['frameRate-mismatch']);
    expect(codes({ video: [{ frameRate: ['25', '60000/2002'] }] })).toEqual([]);
    expect(codes({ video: [{ frameRate: { min: 24, max: '30000/1001' } }] })).toEqual([]);
    expect(codes({ video: [{ frameRate: { min: 30 } }] })).toEqual(['frameRate-mismatch']);
    expect(() => validate(muxed(), { video: [{ frameRate: '29.97' }] })).toThrow(/exact rational/);
  });

  it('reports codec, dimension and profile mismatches with stream details', () => {
    const r = validate(muxed(), { video: [{ codec: ['hevc', 'av1'], width: { min: 3840 }, profile: 'Main' }] });
    expect(r.ok).toBe(false);
    expect(r.findings.map((f) => f.code)).toEqual(['codec-mismatch', 'profile-mismatch', 'width-mismatch']);
    expect(r.findings[0]).toMatchObject({ path: 'video[0].codec', streamIndex: 0, actual: 'h264', expected: ['hevc', 'av1'] });
  });

  it('reports missing required streams but tolerates optional ones', () => {
    expect(codes({ audio: [{ select: { language: 'fra' } }] })).toEqual(['missing-stream']);
    expect(codes({ audio: [{ select: { language: 'fra' }, required: false, codec: 'opus' }] })).toEqual([]);
    expect(codes({ video: [{ codec: 'vp9' }] }, parseFfprobe(fixture('audio')))).toEqual(['missing-stream']);
  });

  it('checks every stream when no selector is given', () => {
    const r = validate(muxed(), { audio: [{ channels: 6 }] });
    expect(r.findings.map((f) => f.streamIndex)).toEqual([1, 2]);
  });

  it('checks dispositions, languages and tags', () => {
    expect(codes({ audio: [{ select: { language: 'hin' }, disposition: { default: true } }] })).toEqual(['disposition.default-mismatch']);
    expect(codes({ subtitles: [{ select: { default: true }, language: 'hin' }] })).toEqual(['language-mismatch']);
    expect(codes({ audio: [{ select: { index: 1 }, tags: { handler_name: 'SoundHandler' } }] })).toEqual([]);
    expect(codes({ container: { tags: { major_brand: 'qt  ' } } })).toEqual(['tags.major_brand-mismatch']);
  });

  it('checks container format, duration, size and stream counts', () => {
    expect(codes({ container: { formatName: ['matroska', 'webm'] } })).toEqual(['formatName-mismatch']);
    expect(codes({ container: { duration: { min: 10 } } })).toEqual(['duration-mismatch']);
    expect(codes({ container: { sizeBytes: { max: 1000 } } })).toEqual(['sizeBytes-mismatch']);
    expect(codes({ streamCounts: { audio: 1, data: 0 } })).toEqual(['stream-count']);
  });

  it('detects duration drift between streams and the container', () => {
    const p = muxed();
    p.streams[1]!.duration = '1.500000';
    const r = validate(p, { maxStreamDurationDrift: 0.1 });
    expect(r.findings).toMatchObject([{ code: 'duration-drift', streamIndex: 1 }]);
  });

  it('detects variable frame rate, duplicate languages and multiple defaults', () => {
    const p = muxed();
    p.streams[0]!.avg_frame_rate = '2997/100';
    p.streams[2]!.tags = { language: 'eng' };
    p.streams[2]!.disposition = { default: 1 };
    expect(codes({ video: [{ constantFrameRate: true }], uniqueLanguages: ['audio'] }, p)).toEqual([
      'constantFrameRate-mismatch',
      'duplicate-language',
      'multiple-defaults',
    ]);
    expect(codes({ singleDefaultPerType: false }, p)).toEqual([]);
  });

  it('handles audio-only and N/A values', () => {
    const p = parseFfprobe(fixture('audio'));
    expect(codes({ audio: [{ codec: 'mp3', channels: { min: 1 } }], container: { duration: { min: 1.5, max: 1.6 } } }, p)).toEqual([]);
    p.streams[0]!.bit_rate = 'N/A';
    expect(codes({ audio: [{ bitRate: { max: 320000 } }] }, p)).toEqual(['bitRate-mismatch']);
  });
});

describe('cli', () => {
  const run = (argv: string[], stdin = '') => {
    let out = '';
    let err = '';
    const code = main(argv, { out: (s) => void (out += s), err: (s) => void (err += s), stdin: () => stdin });
    return { code, out, err };
  };
  const contractFile = new URL('./fixtures/contract.json', import.meta.url).pathname;
  const fx = (n: string) => new URL(`./fixtures/${n}.json`, import.meta.url).pathname;

  it('exits 0 when satisfied and 1 on violations', () => {
    expect(run(['--contract', contractFile, fx('muxed')])).toMatchObject({ code: 0 });
    const bad = run(['--contract', contractFile, fx('video')]);
    expect(bad.code).toBe(1);
    expect(bad.out).toMatch(/missing-stream/);
  });
  it('reads stdin and emits JSON', () => {
    const r = run(['--contract', contractFile, '--format', 'json'], fixture('muxed'));
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toMatchObject([{ file: 'stdin', ok: true }]);
  });
  it('exits 2 on usage and parse errors', () => {
    expect(run([]).code).toBe(2);
    expect(run(['--bogus']).code).toBe(2);
    expect(run(['--contract', contractFile], 'not json')).toMatchObject({ code: 2, err: expect.stringMatching(/invalid JSON/) });
    expect(run(['--help']).code).toBe(0);
  });
});
