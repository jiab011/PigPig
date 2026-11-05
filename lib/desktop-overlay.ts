export type AudioCapturePreview = {
  state: 'idle' | 'connecting' | 'reconnecting' | 'live' | 'finalizing';
  status: string;
  text: string;
};

export type DesktopTranscription = {
  active: boolean;
  available: boolean;
  pending: boolean;
  system: AudioCapturePreview;
  microphone: AudioCapturePreview;
};

export type DesktopOverlaySnapshot = {
  sessionId: string;
  latestQuestion: string;
  pendingQuestion: string;
  busy: boolean;
  notice: string;
  fontSize: '小号' | '标准' | '大号';
  answer: { id: string; question: string; text: string } | null;
  transcription?: DesktopTranscription;
};

export type DesktopOverlayState = DesktopOverlaySnapshot & { protectedFromCapture: boolean };

declare global {
  interface Window {
    pigDesktop?: {
      publish: (snapshot: DesktopOverlaySnapshot) => void;
      clear: (sessionId: string) => void;
      toggle: () => Promise<boolean>;
      onQuickAnswer: (listener: (sessionId: string) => void) => () => void;
      onNotice: (listener: (message: string) => void) => () => void;
    };
    pigOverlay?: {
      onState: (listener: (state: DesktopOverlayState) => void) => () => void;
      quickAnswer: (sessionId: string) => void;
      setTranscription?: (sessionId: string, enabled: boolean) => void;
      close: () => void;
      resize?: (width: number, height: number) => void;
      setProtection: (enabled: boolean) => void;
    };
  }
}

export function splitDesktopAnswer(text: string) {
  const lines = text.trim().split(/\r?\n/);
  const headings: { index: number; level: number; title: string }[] = [];
  let fence = '';
  for (const [index, line] of lines.entries()) {
    const marker = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = '';
      continue;
    }
    if (fence) continue;
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) headings.push({ index, level: heading[1].length, title: heading[2].trim() });
  }
  const spoken = headings.find(heading => /^(简要回答|详细回答|口语版|brief answer|detailed answer|spoken answer)$/i.test(heading.title));
  if (spoken) {
    const end = headings.find(heading => heading.index > spoken.index
      && (heading.level <= spoken.level || /^(补充思路|practice notes)$/i.test(heading.title)))?.index ?? lines.length;
    const preview = lines.slice(spoken.index + 1, end).join('\n').trim();
    if (preview) return { preview, details: lines.slice(end).join('\n').trim() };
  }
  const [first] = text.trim().split(/\r?\n\s*\r?\n/);
  const preview = first.length <= 480 && !text.trimStart().startsWith('```') ? first : '';
  return { preview: preview || text.trim(), details: preview && preview !== text.trim() ? text.trim().slice(preview.length).trim() : '' };
}
