import { connectionSchema, connectionUrl } from '@/lib/connection';
import { z } from 'zod';
import { configuration, failure, findSession, HttpError, identity, mutationGuard, readLinkedDocuments } from '@/lib/server';
import { practiceAnswer } from '@/lib/practice';
import { preferencesSchema } from '@/lib/interview-preferences';
import { transcriptSchema } from '@/lib/transcript';
import { sanitizeAnswerText, streamedAnswerResponse } from '@/lib/answer-stream';
import { prepareQuestionContext } from '@/lib/question-context';
import { retrieveEvidence } from '@/lib/retrieval';
import { buildAnswerPrompt } from '@/lib/answer-prompt';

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
    const interviewerOnly = session.mode !== 'mock' && session.interviewMethod !== 'phone';
    const transcripts = Array.from(new Map([...(session.transcripts || []).slice(-24), ...body.transcripts].map(t => [t.id, t])).values())
      .filter(t => !interviewerOnly || t.speaker !== 'me')
      .sort((a, b) => a.time.localeCompare(b.time))
      .slice(-24);

    const prepared = prepareQuestionContext({
      question: body.question,
      transcripts,
      previousMessages: session.messages || [],
      hasImages: images.length > 0,
      mode: session.mode,
      interviewMethod: session.interviewMethod,
    });

    const retrieval = retrieveEvidence({
      question: prepared.normalizedQuestion,
      questionType: prepared.questionType,
      documents: docs,
      jobDescription: session.jobDescription,
      previousQuestion: prepared.previousTurn?.question,
    });

    const built = buildAnswerPrompt({
      session,
      preferences: body.preferences,
      action: body.action,
      prepared,
      retrieval,
      transcripts,
      images,
    });

    const streamAbort = new AbortController();
    const response = await fetch(`${config.base.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST', redirect: 'manual',
      headers: { Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.model,
        messages: built.messages,
        temperature: built.temperature,
        max_tokens: built.maxTokens,
        ...(body.stream ? { stream: true } : {}),
        ...(new URL(config.base).hostname === 'api.deepseek.com' ? { thinking: { type: 'disabled' } } : {}),
      }),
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
