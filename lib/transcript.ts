import { z } from 'zod';
import type { Transcript } from './types';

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

// Start each deadline when its fragment arrives. Deliver in capture order even
// when a later correction finishes before an earlier one.
export class TranscriptDelivery {
  private tail = Promise.resolve();

  constructor(private readonly waitMs = 2200) {}

  enqueue(raw: Transcript, deliver: (item: Transcript) => void, correction?: Promise<Transcript>) {
    const ready = correction ? this.withDeadline(raw, correction) : Promise.resolve(raw);
    this.tail = this.tail.then(() => ready).then(deliver);
  }

  ready() { return this.tail; }

  private async withDeadline(raw: Transcript, correction: Promise<Transcript>) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<Transcript>(resolve => { timer = setTimeout(() => resolve(raw), this.waitMs); });
      return await Promise.race([correction, deadline]);
    } catch {
      return raw;
    } finally {
      clearTimeout(timer);
    }
  }
}
