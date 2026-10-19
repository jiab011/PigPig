// Adapt DashScope's task/binary protocol to the UI's Realtime events.
export function taskRequest(taskId: string, model: string, action: 'run-task' | 'finish-task') {
  return { header: { action, task_id: taskId, streaming: 'duplex' }, payload: action === 'finish-task' ? { input: {} } : {
    task_group: 'audio', task: 'asr', function: 'recognition', model,
    parameters: { format: 'pcm', sample_rate: 16000, heartbeat: true }, input: {},
  } };
}
export function taskEvent(value: unknown): Record<string, unknown> | null {
  const event = value as { header?: { event?: string; task_id?: string; error_code?: string; error_message?: string }; payload?: { output?: { sentence?: { text?: string; sentence_end?: boolean; begin_time?: number; end_time?: number } } } };
  if (event.header?.event === 'task-started') return { type: 'session.updated' };
  if (event.header?.event === 'task-finished') return { type: 'session.finished' };
  if (event.header?.event === 'task-failed') return { type: 'interview_pig.relay_error', code: event.header.error_code, message: `语音识别任务失败（${event.header.error_code || '未知错误'}）：${event.header.error_message || '请检查模型和调用权限。'}` };
  if (event.header?.event !== 'result-generated') return null;
  const sentence = event.payload?.output?.sentence;
  if (!sentence?.text) return null;
  return sentence.sentence_end ? { type: 'conversation.item.input_audio_transcription.completed', transcript: sentence.text, item_id: `${event.header.task_id}:${sentence.begin_time}:${sentence.end_time}` } : { type: 'conversation.item.input_audio_transcription.text', text: sentence.text };
}
export function decodePcm(audio: unknown) {
  if (typeof audio !== 'string' || audio.length > 64000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(audio)) throw Error('无效的 PCM 数据');
  return Uint8Array.from(atob(audio), character => character.charCodeAt(0));
}
