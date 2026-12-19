import { connectionSchema, connectionUrl } from '@/lib/connection';
import { z } from 'zod';
import { configuration, failure, findSession, HttpError, identity, mutationGuard, readLinkedDocuments } from '@/lib/server';
import { practiceAnswer } from '@/lib/practice';
import { answerInstructions, preferencesSchema } from '@/lib/interview-preferences';
import { transcriptSchema } from '@/lib/transcript';
import { sanitizeAnswerText, streamedAnswerResponse } from '@/lib/answer-stream';

const imageSchema = z.string().max(7_000_000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/);
const answerSchema = z.object({
  question: z.string().trim().min(1).max(12000),
  sessionId: z.string().uuid(),
  action: z.enum(['answer', 'feedback']).default('answer'),
  image: imageSchema.optional(),
  images: z.array(imageSchema).max(4).default([]),
  connection: connectionSchema.optional(),
  preferences: preferencesSchema.prefault({}),
  transcripts: z.array(transcriptSchema).max(24).default([]),
  stream: z.boolean().default(false),
});

export async function POST(request: Request) {
  try {
    mutationGuard(request);
    const owner = await identity(request);
    if (Number(request.headers.get('content-length') || 0) > 7_500_000) throw new HttpError('图片过大。', 413);
    const parsed = answerSchema.safeParse(await request.json());
    if (!parsed.success) throw new HttpError('问题、截图或回答设置格式不正确。');
    const body = parsed.data;
    const images = [...body.images, ...(body.image ? [body.image] : [])];
    if (images.length > 4 || images.reduce((sum, image) => sum + image.length, 0) > 7_000_000) throw new HttpError('最多上传 4 张图片，且总大小不能超过 5MB。', 413);
    const session = await findSession(owner, body.sessionId);
    if (!session) throw new HttpError('请先创建面试。', 404);
    if (session.status === 'complete') throw new HttpError('本场面试已结束，请重新开始或新建面试。');
    let customBase: string | undefined;
    if (body.connection) {
      try { customBase = connectionUrl(body.connection.baseUrl); } catch (error) { throw new HttpError((error as Error).message); }
    }
    const config = body.connection ? { key: body.connection.apiKey, base: customBase!, model: body.connection.model } : configuration();
    if (!config.key) {
      if (images.length) throw new HttpError('截图分析需要配置支持视觉的 AI 服务。图片尚未发送到模型。', 503);
      return Response.json({ answer: practiceAnswer(body.question, session, body.action), source: '练习示例 · 非 AI 生成' });
    }
    if (new URL(config.base).protocol !== 'https:') throw new HttpError('模型服务地址必须使用 HTTPS。', 503);
    const docs = await readLinkedDocuments(owner, session);
    const knowledgeDocs = docs.filter(d => d.kind === 'knowledge');
    const resumeDocs = docs.filter(d => d.kind !== 'knowledge');
    const knowledgeContext = knowledgeDocs.map(d => `<knowledge_document title=${JSON.stringify(d.name)}>\n${d.content.slice(0, 24000)}\n</knowledge_document>`).join('\n').slice(0, 36000);
    const resumeContext = resumeDocs.map(d => `<resume_document title=${JSON.stringify(d.name)}>\n${d.content.slice(0, 16000)}\n</resume_document>`).join('\n').slice(0, 16000);
    const interviewerOnly = session.mode !== 'mock' && session.interviewMethod !== 'phone';
    const transcripts = Array.from(new Map([...(session.transcripts || []).slice(-24), ...body.transcripts].map(t => [t.id, t])).values()).filter(t => !interviewerOnly || t.speaker !== 'me').sort((a, b) => a.time.localeCompare(b.time)).slice(-24);
    const conversation = transcripts.map(t => `${t.speaker === 'me' ? '候选人' : t.speaker === 'interviewer' ? '面试官' : t.speaker === 'phone' ? '手机端面试对话（单麦克风）' : '手动输入'}：${t.text}`).join('\n').slice(-16000);
    const jobDescription = session.jobDescription?.trim();
    const system = `你是面试猪，一名务实的实时面试回答助手。优先给出候选人当场可以直接说出口的回答，辅助分析放在回答之后。目标岗位：${session.role}；公司：${session.company || '未指定'}；编程语言：${session.codingLanguage || '根据题目选择'}；面试方式：${session.interviewMethod === 'phone' ? '手机面试（面试猪运行于手机，仅采集手机麦克风中的对话）' : session.mode === 'mock' ? '模拟练习（候选人提交回答后获取反馈）' : '电脑面试（仅采集面试官的系统音频，不采集候选人麦克风）'}。
${jobDescription ? `以下是用户提供的目标岗位 JD。回答时优先结合其中的职责、技术栈和任职要求：\n<job_description>\n${jobDescription.slice(0, 24000)}\n</job_description>` : '用户暂未提供岗位 JD，请根据目标岗位和关联资料回答。'}
${body.action === 'feedback'
  ? '针对候选人的模拟回答给出具体反馈、改写建议和一条追问；不编造评分。'
  : images.length
    ? '以本次图片中的题目为准，按上传顺序理解多张图片。近期语音转写只作为背景。图中没有清晰题目时，请说明具体缺失的内容。'
    : '根据最近的面试官问题，给出候选人能够理解并使用的回答。不得把候选人的语气词或语音触发词当成新问题。笔试题给出清晰步骤、代码和复杂度。'}
${answerInstructions(body.preferences, session.language, body.action)}
【强关联定制知识库与题库规则】
- 必须优先并深度结合下方用户自定义的定制知识库与题库资料作答：只要面试官的问题与知识库中的题目、知识点、观点、话术、模板或项目案例有关，优先直接沿用知识库中的核心观点、结构、案例和表达，再按所选风格自然润色展开，不要忽略知识库另起炉灶。
- 回答口径与定制知识库及个人简历保持一致，直接输出完整、流畅、可当场脱口而出的回答，不要以“资料不足”“材料里没有”或占位符打断口述。
${knowledgeContext ? `以下是用户自定义的定制知识库 / 题库资料（最高优先级，作答时请强关联）：\n<custom_knowledge_base>\n${knowledgeContext}\n</custom_knowledge_base>` : ''}
${resumeContext ? `以下是用户的简历资料：\n<resume>\n${resumeContext}\n</resume>` : ''}
以下是最近的分角色转写记录，仅作为上下文参考：\n<conversation>\n${conversation}\n</conversation>`;
    const previous = session.messages.slice(-5).flatMap(m => [{ role: 'user', content: m.question }, { role: 'assistant', content: m.answer }]);
    const question = images.length && body.preferences.screenshotPreference ? `${body.question}\n\n截图答题要求：${body.preferences.screenshotPreference}` : body.question;
    const content = images.length ? [{ type: 'text', text: question }, ...images.map(image => ({ type: 'image_url', image_url: { url: image } }))] : question;
    const streamAbort = new AbortController();
    const response = await fetch(`${config.base.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST', redirect: 'manual',
      headers: { Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: config.model, messages: [{ role: 'system', content: system }, ...previous, { role: 'user', content }], temperature: 0.6, max_tokens: body.preferences.answerLength === '详细' || body.preferences.translateAnswer ? 4000 : 2400, ...(body.stream ? { stream: true } : {}), ...(new URL(config.base).hostname === 'api.deepseek.com' ? { thinking: { type: 'disabled' } } : {}) }),
      signal: AbortSignal.any([streamAbort.signal, request.signal, AbortSignal.timeout(55000)]),
    });
    if (!response.ok) {
      if (response.status === 401) throw new HttpError('模型服务认证失败，请检查 API Key。', 502);
      if (response.status === 429) throw new HttpError('模型服务繁忙或额度不足，请稍后重试。', 429);
      if (images.length && [400, 422].includes(response.status)) throw new HttpError('模型无法处理这组截图，请检查模型是否支持图片输入。', 502);
      throw new HttpError('模型服务未能完成请求，请检查模型配置后重试。', 502);
    }
    if (body.stream && response.headers.get('content-type')?.includes('text/event-stream')) {
      return streamedAnswerResponse(response, `AI · ${config.model}`, streamAbort);
    }
    const result = await response.json() as { choices?: { message?: { content?: string } }[] };
    const rawAnswer = result.choices?.[0]?.message?.content;
    const answer = rawAnswer ? sanitizeAnswerText(rawAnswer).trim() : '';
    if (!answer) throw new HttpError('模型返回了空内容，请重试。', 502);
    return Response.json({ answer, source: `AI · ${config.model}` });
  } catch (error) { return failure(error); }
}
