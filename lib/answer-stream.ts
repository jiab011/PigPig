type AnswerUpdate = { answer: string; source: string };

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
        let length = 0;
        for await (const text of modelAnswerDeltas(upstream.body)) {
          length += text.length;
          if (length > 100_000) throw Error('回答过长，请调整回答长度。');
          send({ type: 'delta', text });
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
