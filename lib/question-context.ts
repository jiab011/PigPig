import { mergeTranscriptSegments } from '@/lib/transcript';
import type { Message, Session, Transcript } from '@/lib/types';

export type QuestionType =
  | 'self_intro'
  | 'project_deep'
  | 'behavioral'
  | 'technical'
  | 'system_design'
  | 'coding'
  | 'motivation'
  | 'opinion'
  | 'reverse_q'
  | 'closing'
  | 'other';

export type TermCorrectionRule = {
  pattern: RegExp;
  replacement: string;
  label?: string;
};

export type AppliedCorrection = {
  from: string;
  to: string;
};

export type PreviousTurn = {
  question: string;
  briefAnswer: string;
};

export type PreparedQuestion = {
  rawQuestion: string;
  mergedQuestion: string;
  normalizedQuestion: string;
  appliedCorrections: AppliedCorrection[];
  possiblyNoisyAsr: boolean;
  isFollowUp: boolean;
  previousTurn: PreviousTurn | null;
  questionType: QuestionType;
  mergedFragmentCount: number;
};

// Extensible ASR homophone / misrecognition correction table.
export const ASR_TERM_CORRECTIONS: TermCorrectionRule[] = [
  { pattern: /瑞迪斯|雷迪斯|瑞迪丝|瑞地斯/g, replacement: 'Redis', label: 'Redis' },
  { pattern: /卡夫卡尔|卡夫卡/g, replacement: 'Kafka', label: 'Kafka' },
  { pattern: /麦塞扣|买塞扣|迈塞扣|麦赛扣|迈赛扣|买赛扣/g, replacement: 'MySQL', label: 'MySQL' },
  { pattern: /\bmy\s*sequel\b/gi, replacement: 'MySQL', label: 'MySQL' },
  { pattern: /波斯特格雷|波斯格雷|波斯特格/g, replacement: 'PostgreSQL', label: 'PostgreSQL' },
  { pattern: /斯普林\s*布特|斯普林布特/g, replacement: 'Spring Boot', label: 'Spring Boot' },
  { pattern: /斯普林/g, replacement: 'Spring', label: 'Spring' },
  { pattern: /瑞艾克特|瑞阿克特|里艾克特/g, replacement: 'React', label: 'React' },
  { pattern: /耐克斯特\s*js|耐克斯\s*js/gi, replacement: 'Next.js', label: 'Next.js' },
  { pattern: /维优|威优/g, replacement: 'Vue', label: 'Vue' },
  { pattern: /诺德\s*js/gi, replacement: 'Node.js', label: 'Node.js' },
  { pattern: /太普斯克里普特|泰普斯克里普特/g, replacement: 'TypeScript', label: 'TypeScript' },
  { pattern: /K\s*八\s*S|库伯内蒂斯|库波内蒂斯/gi, replacement: 'K8s', label: 'K8s' },
  { pattern: /恩金克斯|恩静克斯|引擎克斯/g, replacement: 'Nginx', label: 'Nginx' },
  { pattern: /虚你\s*DOM|虚拟\s*dom/g, replacement: '虚拟 DOM', label: '虚拟 DOM' },
  { pattern: /聚促索引|聚族索引/g, replacement: '聚簇索引', label: '聚簇索引' },
  { pattern: /微服物/g, replacement: '微服务', label: '微服务' },
  { pattern: /高并法/g, replacement: '高并发', label: '高并发' },
  { pattern: /红黑数/g, replacement: '红黑树', label: '红黑树' },
  { pattern: /杰森(?=格式|数据|解析|序列化|字段|接口|对象|串)/g, replacement: 'JSON', label: 'JSON' },
  { pattern: /多克(?=容器|镜像|部署|打包)/g, replacement: 'Docker', label: 'Docker' },
  { pattern: /拉格(?=检索|系统|问答|架构|知识库)/g, replacement: 'RAG', label: 'RAG' },
  { pattern: /艾尔阿优/g, replacement: 'LRU', label: 'LRU' },
];

export function correctAsrTerms(
  text: string,
  rules: TermCorrectionRule[] = ASR_TERM_CORRECTIONS,
): { text: string; corrections: AppliedCorrection[] } {
  let result = text;
  const corrections: AppliedCorrection[] = [];
  for (const rule of rules) {
    const flags = rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`;
    const regex = new RegExp(rule.pattern.source, flags);
    result = result.replace(regex, match => {
      if (match !== rule.replacement) {
        corrections.push({ from: match, to: rule.replacement });
      }
      return rule.replacement;
    });
  }
  return { text: result, corrections };
}

function normalizeForMatch(text: string): string {
  return text.toLowerCase().replace(/[\s\p{P}]/gu, '');
}

function parseTimestamp(value: string): number | null {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export function mergeRecentFragments(
  submittedQuestion: string,
  transcripts: Transcript[],
  options: { maxFragments?: number; maxGapMs?: number } = {},
): { text: string; mergedCount: number } {
  const raw = submittedQuestion.trim();
  const maxFragments = options.maxFragments ?? 3;
  const maxGapMs = options.maxGapMs ?? 8000;
  if (!raw || !transcripts.length) return { text: raw, mergedCount: 1 };

  const ordered = [...transcripts]
    .filter(item => item.text?.trim())
    .sort((a, b) => a.time.localeCompare(b.time));
  if (!ordered.length) return { text: raw, mergedCount: 1 };

  const rawNorm = normalizeForMatch(raw);
  let anchorIndex = -1;
  for (let i = ordered.length - 1; i >= 0; i--) {
    const itemNorm = normalizeForMatch(ordered[i].text);
    if (!itemNorm) continue;
    if (itemNorm === rawNorm || rawNorm.endsWith(itemNorm) || itemNorm.endsWith(rawNorm)) {
      anchorIndex = i;
      break;
    }
  }
  if (anchorIndex < 0) return { text: raw, mergedCount: 1 };

  const anchor = ordered[anchorIndex];
  const group: Transcript[] = [anchor];
  for (let i = anchorIndex - 1; i >= 0 && group.length < maxFragments; i--) {
    const prev = ordered[i];
    const next = group[0];
    if (prev.speaker !== anchor.speaker) break;
    const prevTime = parseTimestamp(prev.time);
    const nextTime = parseTimestamp(next.time);
    if (prevTime === null || nextTime === null) break;
    const gap = nextTime - prevTime;
    if (gap < 0 || gap >= maxGapMs) break;
    group.unshift(prev);
  }

  if (group.length <= 1) return { text: raw, mergedCount: 1 };
  const merged = mergeTranscriptSegments(group.map(item => item.text));
  const mergedNorm = normalizeForMatch(merged);
  // If caller already passed a longer/merged version containing all fragments, preserve it.
  if (rawNorm.length >= mergedNorm.length && rawNorm.includes(mergedNorm)) {
    return { text: raw, mergedCount: 1 };
  }
  return { text: merged, mergedCount: group.length };
}

export function extractBriefAnswer(answer: string, maxChars = 180): string {
  const cleaned = answer.trim();
  if (!cleaned) return '';
  const briefMatch = cleaned.match(/##\s*(?:简要回答|简略回答)\s*\n([\s\S]*?)(?=\n##\s|$)/);
  const candidate = (briefMatch ? briefMatch[1] : cleaned).replace(/\s+/g, ' ').trim();
  if (candidate.length <= maxChars) return candidate;
  return `${candidate.slice(0, maxChars).trim()}…`;
}

const STRONG_FOLLOW_UP_RE = /(那如果|为什么这么做|为什么选|为什么不用|具体说说|具体讲讲|刚才你说|你刚才说|前面你说|展开讲讲|展开说说|还有吗|还有别的吗|除此之外|怎么处理的|之后呢|进一步说说|能再详细|那遇到|那你们|那当时|你当时为什么|分片.*之后|上线之后呢)/;
const STANDALONE_NON_FOLLOW_UP_RE = /(自我介绍|介绍一下自己|有什么问题想问|今天就到这|面试就到这|感谢你的时间)/;
const STANDALONE_SHORT_TOPIC_RE = /^(什么是|请解释|介绍一下|讲一下|聊聊|谈谈|说说什么是)/;

export function detectFollowUp(question: string, previousMessages: Message[]): boolean {
  if (!previousMessages.length) return false;
  const trimmed = question.trim();
  if (!trimmed || STANDALONE_NON_FOLLOW_UP_RE.test(trimmed)) return false;
  if (STRONG_FOLLOW_UP_RE.test(trimmed)) return true;
  if (/^(那|那么|还有|然后|接着|继续)/.test(trimmed) && /(呢|吗|怎么|为什么|如何|哪些|哪个|什么)[？?]?$/.test(trimmed)) {
    return true;
  }
  if (STANDALONE_SHORT_TOPIC_RE.test(trimmed)) return false;
  const effectiveLength = normalizeForMatch(trimmed).length;
  return effectiveLength > 0 && effectiveLength < 12;
}

const CLOSING_RE = /(今天就到这|面试就到这|本次面试.*结束|感谢你的时间|感谢您参加|面试体验|评价.*面试体验|回头.*联系|等待.*通知)/;
const REVERSE_Q_RE = /(有什么(问题|想问)|想问我(的)?吗|反问环节|你这边还有什么问题|还有什么想了解)/;
const SELF_INTRO_RE = /(自我介绍|介绍一下(你)?自己|先介绍(一下)?(你)?自己|简单介绍(一下)?(你)?自己)/;
const CODING_RE = /(写一道|手写(代码|一个|实现)?|算法题|编程题|写个(函数|代码|算法)|时间复杂度.*空间复杂度|LeetCode|力扣|用\s*(TypeScript|JavaScript|Python|Go|Java|C\+\+|Rust|SQL)\s*(写|实现)|实现一个.*?(LRU|缓存|调度器|防抖|节流|深拷贝|链表|二叉树|排序|Promise|队列|栈))/i;
const SYSTEM_DESIGN_RE = /(设计一个|如果让你设计|系统设计|架构设计|架构方案|架构上你怎么考虑|高并发.*?(系统|服务|架构)|秒杀系统|抢券系统|短链接|低延迟.*?(系统|架构)|RAG.*?(系统|架构))/i;
const MOTIVATION_RE = /(为什么(想看|选择|想来|离职|离开|换工作|加入|对.{0,12}感兴趣)|职业规划|未来(两三年|三年|五年)|最大.*?(优点|缺点)|优缺点|薪资期望|为什么录用你|为什么招你)/;
const BEHAVIORAL_RE = /(意见不一致|分歧|失败|挫折|压力(特别)?大|团队合作|协作.*困难|沟通.*困难|最困难|最棘手|印象最深|怎么协调|线上突然出故障.*怎么协调|赶着上线|人际冲突|发生过冲突)/;
const PROJECT_DEEP_RE = /(简历|项目|课题|实习|工作经历|你(在.{0,12}[里中]|当时)?亲手|你(当时)?负责|你在.{0,12}(里面|中)做|你那个|排查.{0,16}那次|线上问题|你们.{0,10}(分片|桶|网关|系统|上线)|怎么定位并解决|滑动窗口.*令牌桶|做过什么|最有挑战)/;
const OPINION_RE = /(你怎么看|你觉得|如何看待|怎么权衡|怎么平衡|怎么取舍|对.{0,20}的(看法|理解|影响))/;
const TECHNICAL_RE = /(原理|区别|是什么|为什么(这么快|快|会|要|不能)|怎么(工作|实现|保证|防止|防|排查|解决|优化)|机制|模型|索引|回表|缓存|事务|锁|并发|协程|事件循环|微任务|宏任务|HTTP|TCP|UDP|Redis|MySQL|PostgreSQL|Kafka|Spring|React|Vue|Node\.?js|Go\s*语言|Docker|K8s|JVM|GC|慢查询|GMP|虚拟\s*DOM|响应式|幂等|限流|熔断|消息队列)/i;

export function classifyQuestion(
  normalizedQuestion: string,
  options: {
    hasImages?: boolean;
    isFollowUp?: boolean;
    previousQuestion?: string;
    mode?: Session['mode'];
  } = {},
): QuestionType {
  const q = normalizedQuestion.trim();
  if (options.hasImages) {
    if (CODING_RE.test(q) || /(代码|算法|复杂度|题目|函数|SQL|输入|输出|实现|编译|报错)/i.test(q)) {
      return 'coding';
    }
    return 'other';
  }
  if (!q) return 'other';

  if (CLOSING_RE.test(q)) return 'closing';
  if (REVERSE_Q_RE.test(q)) return 'reverse_q';
  if (SELF_INTRO_RE.test(q)) return 'self_intro';
  if (CODING_RE.test(q)) return 'coding';
  if (SYSTEM_DESIGN_RE.test(q)) return 'system_design';
  if (MOTIVATION_RE.test(q)) return 'motivation';
  if (BEHAVIORAL_RE.test(q)) return 'behavioral';
  if (PROJECT_DEEP_RE.test(q)) return 'project_deep';

  // If this is a follow-up to a project_deep question and not clearly a standalone theory/opinion/coding question,
  // stay in project_deep so we keep the relevant project context.
  if (options.isFollowUp && options.previousQuestion && !OPINION_RE.test(q) && !TECHNICAL_RE.test(q)) {
    const prevType = classifyQuestion(options.previousQuestion);
    if (prevType === 'project_deep' || prevType === 'behavioral') {
      return prevType;
    }
  }

  if (OPINION_RE.test(q)) return 'opinion';
  if (TECHNICAL_RE.test(q)) return 'technical';
  return 'other';
}

export function prepareQuestionContext(params: {
  question: string;
  transcripts?: Transcript[];
  previousMessages?: Message[];
  hasImages?: boolean;
  mode?: Session['mode'];
  interviewMethod?: Session['interviewMethod'];
  correctionRules?: TermCorrectionRule[];
}): PreparedQuestion {
  const rawQuestion = params.question.trim();
  const transcripts = params.transcripts || [];
  const previousMessages = params.previousMessages || [];

  const merged = params.hasImages
    ? { text: rawQuestion, mergedCount: 1 }
    : mergeRecentFragments(rawQuestion, transcripts);

  const corrected = correctAsrTerms(merged.text, params.correctionRules);
  const lastMessage = previousMessages.at(-1) || null;
  const isFollowUp = params.hasImages ? false : detectFollowUp(corrected.text, previousMessages);
  const previousTurn: PreviousTurn | null = isFollowUp && lastMessage
    ? {
      question: lastMessage.question.trim(),
      briefAnswer: extractBriefAnswer(lastMessage.answer),
    }
    : null;

  const questionType = classifyQuestion(corrected.text, {
    hasImages: params.hasImages,
    isFollowUp,
    previousQuestion: previousTurn?.question,
    mode: params.mode,
  });

  const fromVoiceTranscript = transcripts.some(
    item => item.speaker !== 'manual' && item.speaker !== 'me' && normalizeForMatch(item.text).length > 0,
  );
  const possiblyNoisyAsr = !params.hasImages
    && params.mode !== 'mock'
    && (corrected.corrections.length > 0 || merged.mergedCount > 1 || fromVoiceTranscript);

  return {
    rawQuestion,
    mergedQuestion: merged.text,
    normalizedQuestion: corrected.text,
    appliedCorrections: corrected.corrections,
    possiblyNoisyAsr,
    isFollowUp,
    previousTurn,
    questionType,
    mergedFragmentCount: merged.mergedCount,
  };
}
