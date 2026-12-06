/**
 * Output format definitions and FFmpeg argument building.
 *
 * AudioSnap always performs a REAL conversion: FFmpeg demuxes the input
 * container, decodes the audio stream, optionally trims it, and
 * re-encodes it into the selected format. Nothing is ever renamed.
 */

export const AUDIO_FORMATS = [
  {
    id: 'mp3',
    label: 'MP3',
    ext: 'mp3',
    mime: 'audio/mpeg',
    lossy: true,
    codec: 'libmp3lame',
  },
  {
    id: 'm4a',
    label: 'M4A (AAC)',
    ext: 'm4a',
    mime: 'audio/mp4',
    lossy: true,
    codec: 'aac',
  },
  {
    id: 'ogg',
    label: 'OGG (Vorbis)',
    ext: 'ogg',
    mime: 'audio/ogg',
    lossy: true,
    codec: 'libvorbis',
  },
  {
    id: 'wav',
    label: 'WAV (lossless)',
    ext: 'wav',
    mime: 'audio/wav',
    lossy: false,
    codec: 'pcm_s16le',
  },
];

export const BITRATES_KBPS = [128, 160, 192, 256, 320];
export const DEFAULT_FORMAT_ID = 'mp3';
export const DEFAULT_BITRATE_KBPS = 192;

export function getFormat(formatId) {
  return AUDIO_FORMATS.find((f) => f.id === formatId) || AUDIO_FORMATS[0];
}

/**
 * Build the FFmpeg argument list for one extraction job.
 *
 * `-ss` is placed *before* `-i` (fast input seek). Because we always
 * re-encode, the trim points stay sample-accurate. `-map 0:a:0` picks
 * the first audio stream; if the video has none, FFmpeg exits with an
 * error we translate into a friendly message.
 */
export function buildFfmpegArgs({ inputName, outputName, format, bitrateKbps, startSec, endSec }) {
  const clipSeconds = Math.max(0.1, endSec - startSec);
  const codecArgs = format.lossy
    ? ['-c:a', format.codec, '-b:a', `${bitrateKbps}k`]
    : ['-c:a', format.codec];

  return [
    '-hide_banner',
    '-loglevel', 'error',
    '-nostdin',
    '-ss', String(startSec),
    '-i', inputName,
    '-t', String(clipSeconds),
    '-vn',
    '-map', '0:a:0',
    ...codecArgs,
    '-y',
    outputName,
  ];
}
