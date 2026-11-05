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

export function answerInstructions(preferences: InterviewPreferences, language: string, action: 'answer' | 'feedback' = 'answer') {
  const length = { 精简: '详细回答控制在约 150 字', 标准: '详细回答控制在约 350 字', 详细: '详细回答控制在约 700 字' }[preferences.answerLength];
  return [
    preferences.followQuestion ? '答案语言跟随本次问题的主要语言。' : `答案使用${language}。`,
    preferences.brief ? '第一部分必须是“## 简要回答”（2–3 句），随后输出“## 详细回答”。' : '第一部分必须是“## 详细回答”，不要额外给简要回答。',
    action === 'feedback'
      ? '这是模拟面试反馈：简要回答先给出基于候选人原回答的可直接口述的改写示例；详细回答先给出完整改写示例，再用“### 改进建议”给出具体反馈和一条追问。保留候选人的真实事实，缺少的信息用简短占位符，不编造评分。'
      : '简要回答直接写候选人可以当场说出的回答；详细回答也必须先给出完整、可直接口述的回答。使用候选人第一人称，直接回应面试官的问题，不要先分析题型或讲解答题方法。笔试和截图题先直接解题，再给步骤、代码和复杂度。',
    '不要在回答前添加“口语版可以这样说”“你可以这样回答”等引导语，也不要把可直接口述的答案放在讲解之后。',
    action === 'answer' ? '需要补充答题思路或提醒时，只放在完整回答之后的“### 补充思路”中，避免重复口语稿。' : '',
    '如果是面试体验评价、致谢或结束语，先给简短自然的现场回应。只使用对话中明确出现的真实体验；没有依据时不编造顺畅、卡顿、识别错误、被打断的次数或感受，也不声称评价是否影响评分。必要时用简短占位符标明待用户确认的体验。',
    '体验评价题没有提供真实感受时，口语回答仅表达中性致谢，例如“感谢您安排这次面试，也感谢您耐心听我分享。谢谢您听取反馈。”；在补充思路中提醒用户按实际情况补充感受。严格禁止自行添加“流程清楚”“问题贴近岗位”“问题能理解”“操作顺畅”等惯用评价来填充篇幅。',
    `${length}，表达风格为${preferences.answerStyle}。标题后换行，使用易读的段落，代码使用 Markdown 围栏。`,
    preferences.translateQuestion ? `在简要回答和详细回答之后输出“## 问题翻译”，将用户问题翻译为${preferences.questionTranslationLanguage}，不要放在可直接口述的回答前面。` : '',
    preferences.translateAnswer ? `最后输出“## 答案翻译”，将答案翻译为${preferences.answerTranslationLanguage}。即使与答案原文语言相同也遵照设置。` : '',
  ].filter(Boolean).join('\n');
}
