import { z } from 'zod';

export const defaultKeywords = ['我想想', '我想一想', '我想一下', '我思考一下', '我回忆一下', '等我组织下语言', 'Let me see', 'Let me think', 'Let me check', 'Wait a second', 'Give me a second'];

const translationLanguage = z.enum(['中文', 'English', '日本語']);

export const preferencesSchema = z.preprocess(value => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const stored = value as Record<string, unknown>;
  const legacyLanguage = translationLanguage.safeParse(stored.translationLanguage);
  if (!legacyLanguage.success) return stored;
  return {
    ...stored,
    questionTranslationLanguage: stored.questionTranslationLanguage ?? legacyLanguage.data,
    answerTranslationLanguage: stored.answerTranslationLanguage ?? legacyLanguage.data,
  };
}, z.object({
  fontSize: z.enum(['小号', '标准', '大号']).default('标准'),
  autoAnswer: z.boolean().default(false),
  voiceTrigger: z.boolean().default(true),
  sentencePauseMs: z.number().int().min(700).max(3000).default(1400),
  keywords: z.array(z.string().trim().min(1).max(60)).max(30).default(defaultKeywords),
  translateQuestion: z.boolean().default(false),
  translateAnswer: z.boolean().default(false),
  questionTranslationLanguage: translationLanguage.default('中文'),
  answerTranslationLanguage: translationLanguage.default('中文'),
  followQuestion: z.boolean().default(false),
  brief: z.boolean().default(true),
  answerLength: z.enum(['精简', '标准', '详细']).default('标准'),
  answerStyle: z.enum(['自然口语', '条理清晰', 'STAR 结构']).default('自然口语'),
  screenshotAuto: z.boolean().default(false),
  multiScreenshot: z.boolean().default(false),
  screenshotPreference: z.string().max(1000).default('先解释解题思路，再给出代码和时间、空间复杂度。'),
}));
export type InterviewPreferences = z.infer<typeof preferencesSchema>;
export const defaultPreferences = preferencesSchema.parse({});

export function matchesVoiceTrigger(text: string, keywords: string[]) {
  const normalize = (value: string) => value.toLowerCase().replace(/[\s\p{P}]/gu, '');
  const normalized = normalize(text);
  return keywords.some(keyword => normalize(keyword).length > 0 && normalized.includes(normalize(keyword)));
}

export function answerInstructions(preferences: InterviewPreferences, language: string) {
  const length = { 精简: '详细回答控制在约 150 字', 标准: '详细回答控制在约 350 字', 详细: '详细回答控制在约 700 字' }[preferences.answerLength];
  return [
    preferences.followQuestion ? '答案语言跟随本次问题的主要语言。' : `答案使用${language}。`,
    preferences.brief ? '先输出“## 简要回答”（2–3 句），再输出“## 详细回答”。' : '只输出“## 详细回答”，不要额外给简要回答。',
    `${length}，表达风格为${preferences.answerStyle}。标题后换行，使用易读的段落，代码使用 Markdown 围栏。`,
    preferences.translateQuestion ? `先输出“## 问题翻译”，将用户问题翻译为${preferences.questionTranslationLanguage}。` : '',
    preferences.translateAnswer ? `最后输出“## 答案翻译”，将答案翻译为${preferences.answerTranslationLanguage}。即使与答案原文语言相同也遵照设置。` : '',
  ].filter(Boolean).join('\n');
}
