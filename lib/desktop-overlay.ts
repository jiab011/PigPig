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

export type DesktopQuickBinding = { kind: 'key' | 'mouse' | 'media'; code: number; modifiers: number; label: string };
export type DesktopInputControls = {
  available: boolean;
  permission: boolean;
  running: boolean;
  recording: boolean;
  binding: DesktopQuickBinding;
  globalScroll: boolean;
};

export type DesktopOverlayState = DesktopOverlaySnapshot & {
  // Native window exclusion flag; remote meeting output is verified separately.
  protectedFromCapture: boolean;
  captureProtectionAvailable?: boolean;
  inputControls?: DesktopInputControls;
};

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
      captureProtectionAvailable?: boolean;
      onState: (listener: (state: DesktopOverlayState) => void) => () => void;
      quickAnswer: (sessionId: string) => void;
      setTranscription?: (sessionId: string, enabled: boolean) => void;
      close: () => void;
      resize?: (width: number, height: number) => void;
      resizeDrag?: (phase: 'start' | 'move' | 'end') => void;
      setProtection: (enabled: boolean) => void;
      startHotkeyRecording?: () => void;
      cancelHotkeyRecording?: () => void;
      resetQuickShortcut?: () => void;
      setGlobalScroll?: (enabled: boolean) => void;
      requestInputAccess?: () => void;
      openInputSettings?: () => void;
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
    const heading = line.match(/^ {0,3}(#{1,6})\s+(.+)$/);
    if (heading) headings.push({ index, level: heading[1].length, title: heading[2].trim().replace(/\s+#+$/, '') });
  }
  const contentEnd = headings.find(heading => /^(补充思路|practice notes)$/i.test(heading.title))?.index ?? lines.length;
  const spoken = headings.find(heading => heading.index < contentEnd && /^(简要回答|简略回答|详细回答|口语版|brief answer|detailed answer|spoken answer)$/i.test(heading.title));
  if (spoken) {
    const end = headings.find(heading => heading.index > spoken.index
      && heading.index < contentEnd && heading.level <= spoken.level)?.index ?? contentEnd;
    const preview = lines.slice(spoken.index + 1, end).join('\n').trim();
    return { preview, details: lines.slice(end, contentEnd).join('\n').trim() };
  }
  const content = lines.slice(0, contentEnd).join('\n').trim();
  if (/^#{1,6}(?:\s+[^\n]*)?$/.test(content)) return { preview: '', details: '' };
  const [first] = content.split(/\r?\n\s*\r?\n/);
  const preview = first.length <= 480 && !/^(?:```|~~~)/.test(content) ? first : '';
  return { preview: preview || content, details: preview && preview !== content ? content.slice(preview.length).trim() : '' };
}
