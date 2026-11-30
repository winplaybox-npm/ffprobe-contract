# ffprobe-contract

Validate **already-produced** FFprobe JSON against a declarative media delivery contract: codecs, profiles, dimensions, exact rational frame rates, durations, audio layouts, subtitle tracks, languages and dispositions.

- Pure TypeScript, zero runtime dependencies.
- **Never spawns FFmpeg/FFprobe**, never touches the network, no telemetry. You run `ffprobe` in your pipeline; this package only checks its output.
- Frame rates are compared as exact rationals (`30000/1001`), never floats, so 29.97 ≠ 30000/1001 ≠ 30.
- Findings carry a stable `code`, contract `path`, `streamIndex`, `expected` and `actual`.

## Install

```sh
npm install ffprobe-contract
```

## Produce the input

```sh
ffprobe -v error -print_format json -show_streams -show_format master.mp4 > master.probe.json
```

## Library

```ts
import { parseFfprobe, validate, type MediaContract } from 'ffprobe-contract';

const contract: MediaContract = {
  container: { formatName: 'mp4', duration: { min: 60 } },
  streamCounts: { video: 1, audio: { min: 2 }, subtitle: { min: 1 } },
  video: [{ codec: 'h264', profile: ['High', 'Main'], width: 1920, height: 1080, pixFmt: 'yuv420p', frameRate: '30000/1001', constantFrameRate: true }],
  audio: [
    { name: 'english', select: { language: 'eng' }, codec: 'aac', channels: 2, sampleRate: 48000, disposition: { default: true } },
    { name: 'hindi', select: { language: 'hin' }, codec: 'aac', required: false },
  ],
  subtitles: [{ select: { language: 'eng' }, codec: ['mov_text', 'subrip'], disposition: { forced: false } }],
  maxStreamDurationDrift: 0.1,
  uniqueLanguages: ['audio', 'subtitle'],
};

const result = validate(parseFfprobe(probeJsonString), contract);
if (!result.ok) console.error(result.findings);
```

`parseFfprobe` accepts a string, `Uint8Array`/`Buffer` or parsed object and throws `FfprobeParseError` on malformed output.

## CLI

```sh
npx ffprobe-contract --contract delivery.json master.probe.json
ffprobe -v error -print_format json -show_streams -show_format in.mkv | npx ffprobe-contract --contract delivery.json
npx ffprobe-contract --contract delivery.json --format json a.json b.json
```

Exit codes: `0` contract satisfied, `1` violations, `2` usage, contract or parse error.

## Contract reference

| Key | Meaning |
| --- | --- |
| `container.formatName` | One of FFprobe's comma-separated `format_name` values (e.g. `mp4`, `matroska`). |
| `container.duration` / `sizeBytes` / `bitRate` / `tags` | Container-level checks. |
| `streamCounts` | Count per `video`, `audio`, `subtitle`, `data`, `attachment`: number or `{min,max}`. |
| `video[]`, `audio[]`, `subtitles[]` | Stream rules (below). |
| `maxStreamDurationDrift` | Max seconds any audio/video stream may differ from the container duration. |
| `uniqueLanguages` | Disallow two `audio`/`subtitle` streams with the same language (`und` ignored). |
| `singleDefaultPerType` | At most one default stream per type (default `true`). |

Stream rule fields:

- Selection: `select: { language, index, default, forced, title }`. Without `select` the rule applies to **every** stream of that type. `required: false` makes a missing stream acceptable.
- Common: `codec`, `profile`, `language`, `bitRate`, `duration`, `tags`, `disposition` (`default`, `forced`, `hearing_impaired`, `visual_impaired`, `original`, `dub`, `comment`, `attached_pic`).
- Video: `width`, `height`, `pixFmt`, `frameRate`, `constantFrameRate`, `sampleAspectRatio`, `displayAspectRatio`, `fieldOrder`.
- Audio: `channels`, `channelLayout`, `sampleRate`.

Matchers: strings match case-insensitively against a value or list; numbers are exact or `{ min, max }` (inclusive); durations are `{ min, max }` and/or `{ equals, tolerance }` (default tolerance 0.05 s); frame rates are an exact rational (`"30000/1001"`, `25`), a list, or `{ min, max }`. Decimal frame rates in a contract throw a `TypeError`, because they are lossy.

## Finding codes

`missing-stream`, `stream-count`, `<field>-mismatch` (e.g. `codec-mismatch`, `frameRate-mismatch`, `disposition.default-mismatch`, `tags.<key>-mismatch`), `constantFrameRate-mismatch`, `duration-drift`, `duplicate-language`, `multiple-defaults`.

## Limitations

- Only checks what FFprobe reports; it does not decode media or verify bitstream conformance.
- Values FFprobe reports as `N/A` or omits never satisfy a matcher.

## License

MIT
