export type StreamType = 'video' | 'audio' | 'subtitle' | 'data' | 'attachment';

export interface FfprobeStream {
  index: number;
  codec_type?: string;
  codec_name?: string;
  profile?: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  sample_aspect_ratio?: string;
  display_aspect_ratio?: string;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  field_order?: string;
  sample_rate?: string;
  channels?: number;
  channel_layout?: string;
  bit_rate?: string;
  duration?: string;
  disposition?: Record<string, number>;
  tags?: Record<string, string>;
  [key: string]: unknown;
}

export interface FfprobeFormat {
  format_name?: string;
  duration?: string;
  size?: string;
  bit_rate?: string;
  nb_streams?: number;
  tags?: Record<string, string>;
  [key: string]: unknown;
}

export interface FfprobeOutput {
  streams: FfprobeStream[];
  format?: FfprobeFormat;
}

/** Inclusive numeric range. */
export interface Range {
  min?: number;
  max?: number;
}

export type NumberMatcher = number | Range;
export type StringMatcher = string | string[];

/** Exact rational like "30000/1001" or 25, a list of allowed values, or an inclusive range. */
export type RationalMatcher = string | number | Array<string | number> | { min?: string | number; max?: string | number };

export interface DurationMatcher {
  /** Seconds. */
  min?: number;
  max?: number;
  /** Expected seconds; combined with `tolerance` (default 0.05 s). */
  equals?: number;
  tolerance?: number;
}

export interface DispositionMatcher {
  default?: boolean;
  forced?: boolean;
  hearing_impaired?: boolean;
  visual_impaired?: boolean;
  original?: boolean;
  dub?: boolean;
  comment?: boolean;
  attached_pic?: boolean;
}

export interface StreamSelector {
  /** ISO 639-2 language tag (e.g. "eng"). */
  language?: StringMatcher;
  /** Absolute FFprobe stream index. */
  index?: number;
  /** Match on the default disposition flag. */
  default?: boolean;
  /** Match on the forced disposition flag. */
  forced?: boolean;
  /** Match on the "title" tag. */
  title?: string;
}

interface CommonRule {
  /** Human label used in findings. */
  name?: string;
  /** Which stream(s) of this type the rule applies to. Default: every stream of the type. */
  select?: StreamSelector;
  /** If false, a missing stream is not an error. Default true. */
  required?: boolean;
  codec?: StringMatcher;
  profile?: StringMatcher;
  language?: StringMatcher;
  disposition?: DispositionMatcher;
  duration?: DurationMatcher;
  /** bits per second */
  bitRate?: NumberMatcher;
  tags?: Record<string, string>;
}

export interface VideoRule extends CommonRule {
  width?: NumberMatcher;
  height?: NumberMatcher;
  pixFmt?: StringMatcher;
  frameRate?: RationalMatcher;
  /** Require r_frame_rate === avg_frame_rate (constant frame rate). */
  constantFrameRate?: boolean;
  sampleAspectRatio?: StringMatcher;
  displayAspectRatio?: StringMatcher;
  fieldOrder?: StringMatcher;
}

export interface AudioRule extends CommonRule {
  channels?: NumberMatcher;
  channelLayout?: StringMatcher;
  sampleRate?: NumberMatcher;
}

export type SubtitleRule = CommonRule;

export interface MediaContract {
  container?: {
    formatName?: StringMatcher;
    duration?: DurationMatcher;
    sizeBytes?: NumberMatcher;
    bitRate?: NumberMatcher;
    tags?: Record<string, string>;
  };
  streamCounts?: Partial<Record<StreamType, NumberMatcher>>;
  video?: VideoRule[];
  audio?: AudioRule[];
  subtitles?: SubtitleRule[];
  /** Max allowed seconds between any audio/video stream duration and the container duration. */
  maxStreamDurationDrift?: number;
  /** Languages must be unique per stream type (no two "eng" audio tracks). */
  uniqueLanguages?: Array<'audio' | 'subtitle'>;
  /** At most one default stream per type. Default true. */
  singleDefaultPerType?: boolean;
}

export interface Finding {
  code: string;
  path: string;
  message: string;
  streamIndex?: number;
  expected?: unknown;
  actual?: unknown;
}

export interface ValidationResult {
  ok: boolean;
  findings: Finding[];
}
