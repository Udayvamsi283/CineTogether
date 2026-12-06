export interface LoadedSubtitleTrack {
  id: string;
  label: string;
  language: string;
  objectUrl: string;
  format: 'vtt' | 'srt';
}

/**
 * Strips potentially unsafe HTML/script markup from SRT cue lines while preserving
 * basic safe formatting tags (<i>, <b>, <u>) if present, or plain text.
 */
function sanitizeCueText(line: string): string {
  return line
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<\/?(?!i>|b>|u>|\/i>|\/b>|\/u>)[a-z][^>]*>/gi, '')
    .trim();
}

/**
 * Converts SubRip (.srt) text into standard WebVTT format.
 */
export function convertSrtToWebVtt(srtText: string): string {
  const normalized = srtText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const blocks = normalized.split(/\n{2,}/);
  const cues: string[] = [];

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trimEnd());
    if (lines.length < 2) continue;

    let timeLineIdx = 0;
    if (/^\d+$/.test(lines[0]!.trim())) {
      timeLineIdx = 1;
    }

    const rawTime = lines[timeLineIdx];
    if (!rawTime || !rawTime.includes('-->')) continue;

    const vttTime = rawTime.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
    const textLines = lines
      .slice(timeLineIdx + 1)
      .map(sanitizeCueText)
      .filter(Boolean);

    if (textLines.length === 0) continue;
    cues.push(`${vttTime}\n${textLines.join('\n')}`);
  }

  return `WEBVTT\n\n${cues.join('\n\n')}\n`;
}

export async function loadSubtitleFile(file: File): Promise<LoadedSubtitleTrack> {
  const lower = file.name.toLowerCase();
  const rawText = await file.text();
  const isSrt = lower.endsWith('.srt');

  const vttContent = isSrt
    ? convertSrtToWebVtt(rawText)
    : rawText.startsWith('WEBVTT')
      ? rawText
      : `WEBVTT\n\n${rawText}`;

  const blob = new Blob([vttContent], { type: 'text/vtt;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const label = file.name.replace(/\.(vtt|srt)$/i, '');

  return {
    id: `${file.name}-${file.size}-${Date.now()}`,
    label,
    language: 'en',
    objectUrl,
    format: isSrt ? 'srt' : 'vtt',
  };
}
