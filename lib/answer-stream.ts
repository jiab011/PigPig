type AnswerUpdate = { answer: string; source: string };

const LEAD_IN_LINE_RE = /^[ \t]*(?:你可以这样(?:回答|说)|建议你这样(?:回答|说)|口语版(?:可以)?(?:这样说|如下)?|可以直接这样说|以下是(?:可直接口述的|为你准备的|我的)?(?:参考)?(?:回答|口语稿)|下面为你(?:提供|给出)[^：\n]{0,12})[：:，,。]?\s*/;

const META_SENTENCE_RE = /(?:(?:根据|结合)(?:你|您)?(?:提供|给出)的?(?:材料|资料|简历|文档|背景信息)[^。！？!\n]*[。！？!]?|(?:材料|资料|简历|文档)[里中]?(?:没有|未|并未)(?:提到|提供|给出|说明|包含|量化)[^。！？!\n]*[。！？!]?|(?:由于|因为)(?:你|您)?(?:提供|给出)?的?(?:材料|资料|简历|文档)?(?:缺乏|缺少|未提供|没有)[^。！？!\n]{0,24}(?:量化|具体)?(?:数据|结果|数字|信息|材料|资料)[^。！？!\n]*[。！？!]?|(?:当前)?(?:资料|材料)不足(?:以[^。！？!\n]*)?[。！？!]?)/g;

const LEAD_IN_PREFIXES = [
  '你可以这样回答',
  '你可以这样说',
  '建议你这样回答',
  '建议你这样说',
  '口语版可以这样说',
  '口语版如下',
  '口语版',
  '可以直接这样说',
  '以下是',
  '下面为你',
];

const META_TRIGGER_RE = /(材料|资料|简历|文档|根据|结合|由于|因为|当前资料|当前材料)/;
const POTENTIAL_TRIGGER_TAIL_RE = /(?:材|资|简|文|根|结|由|因|当|当前|当前资|当前材)$/;

function couldBeLeadInPrefix(text: string): boolean {
  const trimmed = text.replace(/^[ \t]+/, '');
  if (!trimmed) return true;
  if (trimmed.length > 26) return false;
  return LEAD_IN_PREFIXES.some(prefix => prefix.startsWith(trimmed) || trimmed.startsWith(prefix));
}

function stripGuardLine(line: string, atLineStart: boolean): string {
  let result = line;
  if (atLineStart) {
    result = result.replace(LEAD_IN_LINE_RE, '');
  }
  result = result.replace(META_SENTENCE_RE, '');
  return result;
}

export function createAnswerOutputGuard() {
  let pending = '';
  let atLineStart = true;
  let inCodeFence = false;
  let fenceMarker = '';
  let strippedEmptyLine = false;

  const updateFenceState = (line: string) => {
    const trimmed = line.trimStart();
    if (!inCodeFence) {
      const m = trimmed.match(/^(`{3,}|~{3,})/);
      if (m) {
        inCodeFence = true;
        fenceMarker = m[1][0].repeat(m[1].length);
      }
    } else if (trimmed.startsWith(fenceMarker)) {
      inCodeFence = false;
      fenceMarker = '';
    }
  };

  const emitLine = (lineWithBreak: string, hasBreak: boolean): string => {
    const rawLine = hasBreak ? lineWithBreak.slice(0, -1) : lineWithBreak;
    const wasInFence = inCodeFence;
    if (atLineStart) updateFenceState(rawLine);
    const isFenceLine = inCodeFence !== wasInFence;

    let cleaned: string;
    if (wasInFence || isFenceLine) {
      cleaned = rawLine;
    } else {
      cleaned = stripGuardLine(rawLine, atLineStart);
    }

    const hadContentBefore = rawLine.trim().length > 0;
    const removedEntireLine = !wasInFence && !isFenceLine && hadContentBefore && cleaned.trim().length === 0;
    if (hasBreak) {
      atLineStart = true;
      if (removedEntireLine) {
        strippedEmptyLine = true;
        return '';
      }
      // Collapse extra leading blank line right after a deleted lead-in line
      if (strippedEmptyLine && cleaned.trim().length === 0) {
        strippedEmptyLine = false;
        return '';
      }
      strippedEmptyLine = false;
      return `${cleaned}\n`;
    }
    if (cleaned.length > 0) {
      atLineStart = false;
      strippedEmptyLine = false;
    }
    return cleaned;
  };

  return {
    push(chunk: string): string {
      if (!chunk) return '';
      pending += chunk;
      let out = '';

      while (true) {
        const nl = pending.indexOf('\n');
        if (nl >= 0) {
          const segment = pending.slice(0, nl + 1);
          pending = pending.slice(nl + 1);
          out += emitLine(segment, true);
          continue;
        }

        if (!pending) break;
        if (inCodeFence) {
          // Only hold up to 3 chars at line start in case a closing fence is arriving
          if (atLineStart && /^[\t ]*[`~]{0,3}$/.test(pending)) break;
          out += pending;
          pending = '';
          atLineStart = false;
          break;
        }

        // At line start, hold briefly if a code fence or lead-in prefix could still be forming
        if (atLineStart) {
          const trimmedStart = pending.replace(/^[ \t]+/, '');
          if (/^[`~]{1,3}$/.test(trimmedStart)) break;
          if (couldBeLeadInPrefix(pending)) break;
        }

        // Flush completed sentences inside the current line
        const sentenceMatch = pending.match(/^([\s\S]*?[。！？!?])/);
        if (sentenceMatch) {
          const sentence = sentenceMatch[1];
          pending = pending.slice(sentence.length);
          out += emitLine(sentence, false);
          continue;
        }

        // If a meta-commentary trigger word is present in the unfinished sentence, hold until sentence end or newline
        if (META_TRIGGER_RE.test(pending)) break;

        // Otherwise flush everything except a tiny 1-3 char potential trigger tail
        const tailMatch = pending.match(POTENTIAL_TRIGGER_TAIL_RE);
        if (tailMatch) {
          const safeLen = pending.length - tailMatch[0].length;
          if (safeLen > 0) {
            const safe = pending.slice(0, safeLen);
            pending = pending.slice(safeLen);
            out += emitLine(safe, false);
          }
          break;
        }

        out += emitLine(pending, false);
        pending = '';
        break;
      }

      return out;
    },

    flush(): string {
      if (!pending) return '';
      const remaining = pending;
      pending = '';
      return emitLine(remaining, false);
    },
  };
}

export function sanitizeAnswerText(text: string): string {
  const guard = createAnswerOutputGuard();
  return guard.push(text) + guard.flush();
}

// Decode across arbitrary HTTP/UTF-8 boundaries and cancel a producer when the
// consumer stops early. A broken connection must never become a saved answer.
async function* lines(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let ended = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
      if (pending.length > 1_000_000) throw Error('回答数据过大，请重试。');
      let newline: number;
      while ((newline = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, newline).replace(/\r$/, '');
        pending = pending.slice(newline + 1);
        yield line;
      }
      if (done) { ended = true; break; }
    }
    if (pending) yield pending.replace(/\r$/, '');
  } finally {
    if (!ended) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function* modelAnswerDeltas(body: ReadableStream<Uint8Array>) {
  let data: string[] = [];
  let finished = false;
  // A final blank line also dispatches a frame when EOF follows its data line.
  async function* frames() {
    for await (const line of lines(body)) {
      if (!line) { if (data.length) { yield data.join('\n'); data = []; } }
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }
    if (data.length) yield data.join('\n');
  }
  for await (const frame of frames()) {
    if (frame.trim() === '[DONE]') { finished = true; break; }
    const event = JSON.parse(frame) as { error?: unknown; choices?: { delta?: { content?: string }; finish_reason?: string | null }[] };
    if (event.error) throw Error('模型服务未能完成回答，请重试。');
    const choice = event.choices?.[0];
    if (typeof choice?.delta?.content === 'string' && choice.delta.content) yield choice.delta.content;
    if (choice?.finish_reason) {
      if (choice.finish_reason !== 'stop') throw Error('模型回答未完整生成，请重试或调整回答长度。');
      finished = true;
    }
  }
  if (!finished) throw Error('回答连接中断，请重新快答。');
}

export function streamedAnswerResponse(upstream: Response, source: string, abort: AbortController) {
  let cancelled = false;
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (value: object) => { if (!cancelled) controller.enqueue(encoder.encode(JSON.stringify(value) + '\n')); };
      try {
        if (!upstream.body) throw Error('模型返回了空内容，请重试。');
        send({ type: 'start', source });
        const guard = createAnswerOutputGuard();
        let length = 0;
        for await (const text of modelAnswerDeltas(upstream.body)) {
          const safe = guard.push(text);
          if (!safe) continue;
          length += safe.length;
          if (length > 100_000) throw Error('回答过长，请调整回答长度。');
          send({ type: 'delta', text: safe });
        }
        const tail = guard.flush();
        if (tail) {
          length += tail.length;
          if (length > 100_000) throw Error('回答过长，请调整回答长度。');
          send({ type: 'delta', text: tail });
        }
        if (!length) throw Error('模型返回了空内容，请重试。');
        send({ type: 'done' });
      } catch {
        send({ type: 'error', message: '回答生成中断，当前内容尚未保存，请重新快答。' });
      } finally {
        if (!cancelled) controller.close();
        abort.abort();
      }
    },
    cancel() { cancelled = true; abort.abort(); },
  });
  return new Response(body, { headers: {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'private, no-store', 'X-Accel-Buffering': 'no',
  } });
}

export async function readAnswerResponse(response: Response, update: (value: AnswerUpdate) => void): Promise<AnswerUpdate> {
  if (!response.ok || !response.headers.get('content-type')?.includes('application/x-ndjson')) {
    const result = await response.json() as { answer?: string; source?: string; error?: string };
    if (!response.ok || !result.answer?.trim()) throw Error(result.error || '回答生成失败，请重试。');
    const value = { answer: result.answer, source: result.source || 'AI' };
    update(value);
    return value;
  }
  if (!response.body) throw Error('回答连接中断，请重新快答。');
  let answer = '', source = 'AI', finished = false;
  for await (const line of lines(response.body)) {
    if (!line.trim()) continue;
    const event = JSON.parse(line) as { type: string; source?: string; text?: string; message?: string };
    if (event.type === 'start' && typeof event.source === 'string') source = event.source;
    else if (event.type === 'delta' && typeof event.text === 'string') {
      answer += event.text;
      if (answer.length > 100_000) throw Error('回答数据过大，请重试。');
      update({ answer, source });
    } else if (event.type === 'error') throw Error(event.message || '回答连接中断，请重新快答。');
    else if (event.type === 'done') { finished = true; break; }
    else throw Error('回答数据格式不正确，请重试。');
  }
  if (!finished || !answer.trim()) throw Error('回答连接中断，当前内容尚未保存，请重新快答。');
  return { answer, source };
}
