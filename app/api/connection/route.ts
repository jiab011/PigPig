import { connectionSchema, connectionUrl } from '@/lib/connection';
import { configuration, failure, HttpError, identity, mutationGuard } from '@/lib/server';
import { z } from 'zod';

const requestSchema = z.object({
  connection: connectionSchema.optional(),
  message: z.string().trim().min(1).max(1_200).optional(),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().trim().min(1).max(3_000),
      }),
    )
    .max(6)
    .optional(),
});

export async function POST(request: Request) {
  try {
    mutationGuard(request);
    await identity(request);
    const parsed = requestSchema.safeParse(await request.json());
    if (!parsed.success) throw new HttpError('请填写完整的连接信息或测试消息。');

    const configured = configuration();
    const connection = parsed.data.connection || { apiKey: configured.key, baseUrl: configured.base, model: configured.model };
    if (!connection.apiKey) throw new HttpError('项目尚未配置模型密钥，请填写 API Key 或配置 .env 后重启。');
    let base: string;
    try {
      base = connectionUrl(connection.baseUrl);
    } catch (error) {
      throw new HttpError((error as Error).message);
    }

    const isChatTest = Boolean(parsed.data.message);
    const messages = isChatTest
      ? [
          {
            role: 'system',
            content: '你正在进行面试猪的模型连接测试。简洁、直接地回答用户的问题。',
          },
          ...(parsed.data.history || []),
          { role: 'user', content: parsed.data.message! },
        ]
      : [{ role: 'user', content: 'Reply OK.' }];
    const response = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      // Do not forward an API key to a redirect destination.
      redirect: 'manual',
      headers: {
        Authorization: `Bearer ${connection.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: connection.model,
        messages,
        max_tokens: isChatTest ? 420 : 24,
        ...(isChatTest ? { temperature: 0.5 } : {}),
        ...(new URL(base).hostname === 'api.deepseek.com'
          ? { thinking: { type: 'disabled' } }
          : {}),
      }),
      signal: AbortSignal.timeout(isChatTest ? 45_000 : 25_000),
    });
    if (!response.ok) {
      throw new HttpError(
        response.status === 401
          ? '密钥验证失败，请检查 API Key。'
          : response.status === 402
            ? '模型账户余额不足，请检查服务账户。'
            : `连接失败（${response.status}），请检查 URL、模型名称及账户额度。`,
        400,
      );
    }
    const data = (await response.json()) as { choices?: { message?: { content?: string } }[] };
    const answer = data.choices?.[0]?.message?.content?.trim();
    if (!answer) throw new HttpError('服务没有返回有效回答，请检查模型名称。');
    return Response.json(isChatTest ? { ok: true, answer } : { ok: true });
  } catch (error) {
    return failure(error);
  }
}
