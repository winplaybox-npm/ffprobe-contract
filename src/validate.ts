import { compareRational, formatRational, parseRational, rationalEquals, type Rational } from './rational.js';
import type {
  AudioRule,
  DispositionMatcher,
  DurationMatcher,
  FfprobeOutput,
  FfprobeStream,
  Finding,
  MediaContract,
  NumberMatcher,
  RationalMatcher,
  StreamSelector,
  StreamType,
  StringMatcher,
  SubtitleRule,
  ValidationResult,
  VideoRule,
} from './types.js';

const DEFAULT_TOLERANCE = 0.05;

const num = (v: unknown): number | undefined => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string' && v.trim() !== '' && v !== 'N/A') {
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
};

const list = (m: StringMatcher): string[] => (Array.isArray(m) ? m : [m]);

export function matchString(m: StringMatcher, actual: unknown): boolean {
  return typeof actual === 'string' && list(m).some((x) => x.toLowerCase() === actual.toLowerCase());
}

export function matchNumber(m: NumberMatcher, actual: unknown): boolean {
  const n = num(actual);
  if (n === undefined) return false;
  if (typeof m === 'number') return n === m;
  return (m.min === undefined || n >= m.min) && (m.max === undefined || n <= m.max);
}

export function matchDuration(m: DurationMatcher, actual: unknown): boolean {
  const n = num(actual);
  if (n === undefined) return false;
  if (m.equals !== undefined && Math.abs(n - m.equals) > (m.tolerance ?? DEFAULT_TOLERANCE)) return false;
  return (m.min === undefined || n >= m.min) && (m.max === undefined || n <= m.max);
}

function rat(v: string | number, what: string): Rational {
  const r = parseRational(v);
  if (!r) throw new TypeError(`contract ${what}: "${v}" is not an exact rational (use e.g. "30000/1001", not 29.97)`);
  return r;
}

export function matchRational(m: RationalMatcher, actual: unknown): boolean {
  const a = parseRational(actual);
  if (!a) return false;
  if (typeof m === 'string' || typeof m === 'number') return rationalEquals(a, rat(m, 'frameRate'));
  if (Array.isArray(m)) return m.some((x) => rationalEquals(a, rat(x, 'frameRate')));
  return (
    (m.min === undefined || compareRational(a, rat(m.min, 'frameRate.min')) >= 0) &&
    (m.max === undefined || compareRational(a, rat(m.max, 'frameRate.max')) <= 0)
  );
}

const flag = (s: FfprobeStream, k: string): boolean => (s.disposition?.[k] ?? 0) === 1;
const lang = (s: FfprobeStream): string | undefined => s.tags?.language;
const label = (s: FfprobeStream) => `stream #${s.index}`;

function selectorMatches(sel: StreamSelector | undefined, s: FfprobeStream): boolean {
  if (!sel) return true;
  if (sel.index !== undefined && s.index !== sel.index) return false;
  if (sel.language !== undefined && !matchString(sel.language, lang(s))) return false;
  if (sel.default !== undefined && flag(s, 'default') !== sel.default) return false;
  if (sel.forced !== undefined && flag(s, 'forced') !== sel.forced) return false;
  if (sel.title !== undefined && s.tags?.title !== sel.title) return false;
  return true;
}

function describeRange(m: NumberMatcher | DurationMatcher): unknown {
  return m;
}

class Collector {
  findings: Finding[] = [];
  add(f: Finding) {
    this.findings.push(f);
  }
}

type CheckRule = VideoRule & AudioRule & SubtitleRule;

function checkStream(c: Collector, rule: CheckRule, s: FfprobeStream, path: string) {
  const fail = (field: string, expected: unknown, actual: unknown, message?: string) =>
    c.add({
      code: `${field}-mismatch`,
      path: `${path}.${field}`,
      streamIndex: s.index,
      expected,
      actual,
      message: message ?? `${label(s)}: ${field} ${JSON.stringify(actual ?? null)} does not satisfy ${JSON.stringify(expected)}`,
    });
  const str = (field: string, m: StringMatcher | undefined, actual: unknown) => {
    if (m !== undefined && !matchString(m, actual)) fail(field, m, actual);
  };
  const n = (field: string, m: NumberMatcher | undefined, actual: unknown) => {
    if (m !== undefined && !matchNumber(m, actual)) fail(field, describeRange(m), actual);
  };

  str('codec', rule.codec, s.codec_name);
  str('profile', rule.profile, s.profile);
  str('language', rule.language, lang(s));
  n('bitRate', rule.bitRate, s.bit_rate);
  if (rule.duration && !matchDuration(rule.duration, s.duration)) fail('duration', rule.duration, s.duration);
  if (rule.tags)
    for (const [k, v] of Object.entries(rule.tags)) if (s.tags?.[k] !== v) fail(`tags.${k}`, v, s.tags?.[k]);
  if (rule.disposition)
    for (const [k, v] of Object.entries(rule.disposition as Record<string, boolean>))
      if (flag(s, k) !== v) fail(`disposition.${k}`, v, flag(s, k));

  n('width', rule.width, s.width);
  n('height', rule.height, s.height);
  str('pixFmt', rule.pixFmt, s.pix_fmt);
  str('sampleAspectRatio', rule.sampleAspectRatio, s.sample_aspect_ratio);
  str('displayAspectRatio', rule.displayAspectRatio, s.display_aspect_ratio);
  str('fieldOrder', rule.fieldOrder, s.field_order);
  if (rule.frameRate !== undefined) {
    const actual = s.avg_frame_rate && s.avg_frame_rate !== '0/0' ? s.avg_frame_rate : s.r_frame_rate;
    if (!matchRational(rule.frameRate, actual)) fail('frameRate', rule.frameRate, actual);
  }
  if (rule.constantFrameRate) {
    const r = parseRational(s.r_frame_rate);
    const a = parseRational(s.avg_frame_rate);
    if (!r || !a || !rationalEquals(r, a))
      fail(
        'constantFrameRate',
        true,
        { r_frame_rate: s.r_frame_rate, avg_frame_rate: s.avg_frame_rate },
        `${label(s)}: r_frame_rate ${s.r_frame_rate} != avg_frame_rate ${s.avg_frame_rate} (variable frame rate)`,
      );
  }

  n('channels', rule.channels, s.channels);
  str('channelLayout', rule.channelLayout, s.channel_layout);
  n('sampleRate', rule.sampleRate, s.sample_rate);
}

const typeOf = (s: FfprobeStream) => s.codec_type ?? 'unknown';

function checkRules(c: Collector, rules: CheckRule[] | undefined, type: StreamType, key: string, streams: FfprobeStream[]) {
  rules?.forEach((rule, i) => {
    const path = `${key}[${i}]${rule.name ? `(${rule.name})` : ''}`;
    const candidates = streams.filter((s) => typeOf(s) === type && selectorMatches(rule.select, s));
    if (candidates.length === 0) {
      if (rule.required !== false)
        c.add({
          code: 'missing-stream',
          path,
          expected: rule.select ?? { type },
          message: `no ${type} stream matches ${rule.select ? JSON.stringify(rule.select) : 'this rule'}`,
        });
      return;
    }
    for (const s of candidates) checkStream(c, rule, s, path);
  });
}

/** Validates parsed FFprobe output against a contract. Pure: no I/O, no process spawning. */
export function validate(probe: FfprobeOutput, contract: MediaContract): ValidationResult {
  const c = new Collector();
  const streams = probe.streams;
  const format = probe.format ?? {};

  const ct = contract.container;
  if (ct) {
    if (ct.formatName !== undefined) {
      const names = (format.format_name ?? '').split(',');
      if (!list(ct.formatName).some((n) => names.includes(n)))
        c.add({
          code: 'formatName-mismatch',
          path: 'container.formatName',
          expected: ct.formatName,
          actual: format.format_name,
          message: `container format "${format.format_name ?? ''}" is not one of ${JSON.stringify(ct.formatName)}`,
        });
    }
    if (ct.duration && !matchDuration(ct.duration, format.duration))
      c.add({ code: 'duration-mismatch', path: 'container.duration', expected: ct.duration, actual: format.duration, message: `container duration ${format.duration ?? 'unknown'} does not satisfy ${JSON.stringify(ct.duration)}` });
    if (ct.sizeBytes !== undefined && !matchNumber(ct.sizeBytes, format.size))
      c.add({ code: 'sizeBytes-mismatch', path: 'container.sizeBytes', expected: ct.sizeBytes, actual: format.size, message: `container size ${format.size ?? 'unknown'} does not satisfy ${JSON.stringify(ct.sizeBytes)}` });
    if (ct.bitRate !== undefined && !matchNumber(ct.bitRate, format.bit_rate))
      c.add({ code: 'bitRate-mismatch', path: 'container.bitRate', expected: ct.bitRate, actual: format.bit_rate, message: `container bit rate ${format.bit_rate ?? 'unknown'} does not satisfy ${JSON.stringify(ct.bitRate)}` });
    if (ct.tags)
      for (const [k, v] of Object.entries(ct.tags))
        if (format.tags?.[k] !== v)
          c.add({ code: `tags.${k}-mismatch`, path: `container.tags.${k}`, expected: v, actual: format.tags?.[k], message: `container tag ${k} is ${JSON.stringify(format.tags?.[k] ?? null)}, expected ${JSON.stringify(v)}` });
  }

  if (contract.streamCounts)
    for (const [type, m] of Object.entries(contract.streamCounts) as Array<[StreamType, NumberMatcher]>) {
      const count = streams.filter((s) => typeOf(s) === type).length;
      if (!matchNumber(m, count))
        c.add({ code: 'stream-count', path: `streamCounts.${type}`, expected: m, actual: count, message: `${count} ${type} stream(s), expected ${JSON.stringify(m)}` });
    }

  checkRules(c, contract.video, 'video', 'video', streams);
  checkRules(c, contract.audio, 'audio', 'audio', streams);
  checkRules(c, contract.subtitles, 'subtitle', 'subtitles', streams);

  if (contract.maxStreamDurationDrift !== undefined) {
    const total = num(format.duration);
    if (total !== undefined)
      for (const s of streams) {
        const t = typeOf(s);
        if (t !== 'audio' && t !== 'video') continue;
        const d = num(s.duration);
        if (d === undefined) continue;
        const drift = Math.abs(d - total);
        if (drift > contract.maxStreamDurationDrift)
          c.add({ code: 'duration-drift', path: 'maxStreamDurationDrift', streamIndex: s.index, expected: contract.maxStreamDurationDrift, actual: Number(drift.toFixed(6)), message: `${label(s)} (${t}) duration ${d}s drifts ${drift.toFixed(3)}s from container ${total}s` });
      }
  }

  for (const t of contract.uniqueLanguages ?? []) {
    const seen = new Map<string, number>();
    for (const s of streams.filter((x) => typeOf(x) === t)) {
      const l = lang(s);
      if (!l || l === 'und') continue;
      const prev = seen.get(l);
      if (prev !== undefined)
        c.add({ code: 'duplicate-language', path: `uniqueLanguages.${t}`, streamIndex: s.index, actual: l, message: `${label(s)} repeats ${t} language "${l}" already used by stream #${prev}` });
      else seen.set(l, s.index);
    }
  }

  if (contract.singleDefaultPerType !== false)
    for (const t of ['video', 'audio', 'subtitle'] as const) {
      const defaults = streams.filter((s) => typeOf(s) === t && flag(s, 'default'));
      if (defaults.length > 1)
        c.add({ code: 'multiple-defaults', path: `singleDefaultPerType.${t}`, actual: defaults.map((s) => s.index), message: `${defaults.length} ${t} streams are marked default: ${defaults.map((s) => `#${s.index}`).join(', ')}` });
    }

  return { ok: c.findings.length === 0, findings: c.findings };
}

export { formatRational };
export type { DispositionMatcher };
