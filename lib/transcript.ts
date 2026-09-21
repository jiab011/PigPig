import { z } from 'zod';

export const transcriptSchema = z.object({
  id: z.string().uuid(),
  text: z.string().trim().min(1).max(12000),
  speaker: z.enum(['me', 'interviewer', 'phone', 'manual']),
  time: z.string().datetime(),
  originalText: z.string().trim().min(1).max(12000).optional(),
  correction: z.enum(['pending', 'corrected', 'unchanged', 'failed']).optional(),
  correctionNote: z.string().trim().max(160).optional(),
});

export function mergeTranscriptSegments(parts: string[]) {
  return parts.map(part => part.trim()).filter(Boolean).reduce((merged, part) => {
    if (!merged) return part;
    if (merged === part || merged.endsWith(part)) return merged;
    if (part.startsWith(merged)) return part;
    const maxOverlap = Math.min(80, merged.length, part.length);
    for (let length = maxOverlap; length >= 3; length -= 1) {
      if (merged.endsWith(part.slice(0, length))) return `${merged}${part.slice(length)}`;
    }
    const needsSpace = /[A-Za-z0-9.!?,;:'"\])}]$/.test(merged) && /^[A-Za-z0-9]/.test(part);
    return `${merged}${needsSpace ? ' ' : ''}${part}`;
  }, '').slice(0, 12000);
}

export class TranscriptAccumulator {
  private segments: string[] = [];

  add(text: string) {
    if (text.trim()) this.segments = [...this.segments, text].slice(-24);
    return this.preview();
  }

  preview(partial = '') {
    return mergeTranscriptSegments([...this.segments, partial]);
  }

  take(partial = '') {
    const text = this.preview(partial);
    this.segments = [];
    return text;
  }

  clear() { this.segments = []; }
  get pending() { return this.segments.length > 0; }
}
