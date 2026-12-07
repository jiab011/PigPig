import type { QuestionType } from '@/lib/question-context';
import type { Document } from '@/lib/types';

export type DocumentChunk = {
  docId: string;
  docName: string;
  docKind: Document['kind'];
  sectionTitle: string;
  text: string;
};

export type ScoredChunk = DocumentChunk & {
  score: number;
  matchedTerms: string[];
};

export type RetrievalResult = {
  candidateProfile: string;
  jdSummary: string;
  chunks: ScoredChunk[];
  totalChunkChars: number;
  skippedByPolicy: boolean;
};

const STOP_BIGRAMS = new Set([
  '什么', '怎么', '如何', '为什', '什么', '一下', '一个', '这个', '那个', '可以', '进行', '通过',
  '如果', '然后', '因为', '所以', '我们', '你们', '他们', '自己', '没有', '不是', '就是', '还是',
  '但是', '或者', '主要', '一般', '具体', '详细', '简单', '问题', '回答', '介绍', '工作', '时候',
  '方面', '以及', '相关', '比较', '非常', '感觉', '觉得', '应该', '需要', '能够', '现在', '目前',
  '时候', '这里', '那里', '一些', '一点', '一下', '比如', '例如', '讲讲', '说说', '聊聊', '一下',
  '请问', '你好', '好的', '谢谢', '感谢', '时间', '面试', '经历', '项目', '里面', '其中',
]);

const ENGLISH_STOP = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'your', 'what', 'how', 'why',
  'are', 'was', 'were', 'been', 'will', 'can', 'not', 'but', 'all', 'use', 'using', 'used',
]);

const SHORT_TECH_TERMS = new Set(['go', 'js', 'ts', 'ai', 'db', 'io', 'os', 'ui', 'ux', 'ci', 'cd', 'qa', 'ip']);

export type TokenSet = {
  tech: Set<string>;
  cjk: Set<string>;
};

export function tokenize(text: string): TokenSet {
  const tech = new Set<string>();
  const cjk = new Set<string>();
  const lower = text.toLowerCase();

  for (const match of lower.matchAll(/[a-z][a-z0-9.+#_-]{1,24}/g)) {
    const token = match[0].replace(/[._-]+$/, '');
    if (!token || ENGLISH_STOP.has(token)) continue;
    if (token.length >= 3 || SHORT_TECH_TERMS.has(token)) {
      tech.add(token);
    }
  }

  for (const run of text.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    const segment = run[0];
    for (let i = 0; i < segment.length - 1; i++) {
      const bg = segment.slice(i, i + 2);
      if (!STOP_BIGRAMS.has(bg)) cjk.add(bg);
    }
  }

  return { tech, cjk };
}

function splitLongParagraph(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const sentences = text.split(/(?<=[。！？!?；;\n])/).map(s => s.trim()).filter(Boolean);
  const parts: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    if (!current) {
      current = sentence.slice(0, maxChars);
      if (sentence.length > maxChars) {
        parts.push(current);
        current = sentence.slice(maxChars);
      }
      continue;
    }
    if (current.length + sentence.length + 1 <= maxChars) {
      current += (current.endsWith('\n') ? '' : '\n') + sentence;
    } else {
      parts.push(current);
      current = sentence;
    }
  }
  if (current) parts.push(current);
  return parts;
}

export function chunkDocument(
  doc: Document,
  options: { minChars?: number; maxChars?: number } = {},
): DocumentChunk[] {
  const minChars = options.minChars ?? 300;
  const maxChars = options.maxChars ?? 800;
  const raw = (doc.content || '').replace(/\r\n?/g, '\n').trim();
  if (!raw) return [];

  // Split into heading-scoped sections first
  const lines = raw.split('\n');
  const sections: { title: string; body: string }[] = [];
  let currentTitle = doc.name;
  let buffer: string[] = [];

  const flushSection = () => {
    const body = buffer.join('\n').trim();
    if (body) sections.push({ title: currentTitle, body });
    buffer = [];
  };

  for (const line of lines) {
    const heading = line.match(/^#{1,4}\s+(.+)$/) || line.match(/^\*\*(项目[一二三四五六七八九十\d]+[^*]{1,40})\*\*$/);
    if (heading) {
      flushSection();
      currentTitle = heading[1].trim();
      buffer.push(line);
    } else {
      buffer.push(line);
    }
  }
  flushSection();

  const chunks: DocumentChunk[] = [];
  for (const section of sections) {
    const paragraphs = section.body
      .split(/\n{2,}/)
      .map(p => p.trim())
      .filter(Boolean)
      .flatMap(p => splitLongParagraph(p, maxChars));

    let acc = '';
    for (const para of paragraphs) {
      if (!acc) {
        acc = para;
      } else if (acc.length + para.length + 2 <= maxChars && (acc.length < minChars || acc.length + para.length + 2 <= 650)) {
        acc = `${acc}\n\n${para}`;
      } else {
        chunks.push({ docId: doc.id, docName: doc.name, docKind: doc.kind, sectionTitle: section.title, text: acc });
        acc = para;
      }
    }
    if (acc) {
      chunks.push({ docId: doc.id, docName: doc.name, docKind: doc.kind, sectionTitle: section.title, text: acc });
    }
  }

  return chunks;
}

export function buildCandidateProfile(documents: Document[], maxChars = 600): string {
  if (!documents.length) return '';
  const resumes = documents.filter(d => d.kind === 'resume');
  const primary = resumes.length ? resumes : documents.slice(0, 1);
  const parts: string[] = [];

  for (const doc of primary) {
    const lines = (doc.content || '').replace(/\r\n?/g, '\n').split('\n').map(l => l.trim()).filter(Boolean);
    const highlights: string[] = [];
    for (const line of lines) {
      // Keep basic info, education, years, tech stack, company/role headers, project titles, and result lines
      const isKeyLine =
        /^#{1,4}\s/.test(line)
        || /^\*\*项目/.test(line)
        || /^[-•*]?\s*(学历|工作年限|年限|核心技术栈|技术栈|专业|学校|方向|结果|目标岗位|公司)/.test(line)
        || highlights.length < 6;
      if (isKeyLine) {
        highlights.push(line.replace(/^#+\s*/, ''));
      }
      if (highlights.join('\n').length >= maxChars) break;
    }
    if (highlights.length) parts.push(highlights.join('\n'));
  }

  const combined = parts.join('\n').trim();
  if (combined.length <= maxChars) return combined;
  return `${combined.slice(0, maxChars - 1).trim()}…`;
}

export function summarizeJobDescription(jobDescription?: string, maxChars = 2000): string {
  const cleaned = (jobDescription || '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!cleaned) return '';
  if (cleaned.length <= maxChars) return cleaned;
  // Prefer keeping role/responsibilities/requirements paragraphs up to maxChars
  const paragraphs = cleaned.split(/\n{2,}/);
  const kept: string[] = [];
  let len = 0;
  for (const para of paragraphs) {
    if (len + para.length + 2 > maxChars) break;
    kept.push(para);
    len += para.length + 2;
  }
  if (!kept.length) return `${cleaned.slice(0, maxChars - 1).trim()}…`;
  return kept.join('\n\n');
}

function scoreChunk(
  chunk: DocumentChunk,
  queryTokens: TokenSet,
  prevTokens: TokenSet | null,
  jdTokens: TokenSet | null,
): ScoredChunk {
  const chunkTokens = tokenize(chunk.text);
  const titleTokens = tokenize(chunk.sectionTitle);
  const matchedTerms: string[] = [];
  let score = 0;

  for (const term of queryTokens.tech) {
    if (chunkTokens.tech.has(term)) {
      score += titleTokens.tech.has(term) ? 3.2 : 2.0;
      matchedTerms.push(term);
    }
  }
  for (const bg of queryTokens.cjk) {
    if (chunkTokens.cjk.has(bg)) {
      score += titleTokens.cjk.has(bg) ? 2.0 : 1.1;
      matchedTerms.push(bg);
    }
  }

  if (prevTokens) {
    for (const term of prevTokens.tech) {
      if (!queryTokens.tech.has(term) && chunkTokens.tech.has(term)) {
        score += 1.4;
        matchedTerms.push(`prev:${term}`);
      }
    }
    for (const bg of prevTokens.cjk) {
      if (!queryTokens.cjk.has(bg) && chunkTokens.cjk.has(bg)) {
        score += 0.75;
        matchedTerms.push(`prev:${bg}`);
      }
    }
  }

  if (jdTokens && score > 0) {
    let jdBonus = 0;
    for (const term of jdTokens.tech) {
      if (chunkTokens.tech.has(term)) jdBonus += 0.2;
    }
    for (const bg of jdTokens.cjk) {
      if (chunkTokens.cjk.has(bg)) jdBonus += 0.08;
    }
    score += Math.min(1.2, jdBonus);
  }

  // Mild length normalization so oversized chunks don't dominate solely by volume
  const normFactor = 1 / (1 + Math.max(0, chunk.text.length - 500) / 1600);
  const finalScore = Number((score * normFactor).toFixed(3));
  return { ...chunk, score: finalScore, matchedTerms: [...new Set(matchedTerms)] };
}

const STRICT_NO_EXP_TYPES = new Set<QuestionType>(['coding', 'opinion', 'reverse_q', 'closing']);
const THRESHOLD_EXP_TYPES = new Set<QuestionType>(['technical', 'system_design', 'other']);
const PROFILE_ONLY_TYPES = new Set<QuestionType>(['self_intro', 'motivation']);
const HYPOTHETICAL_ONLY_RE = /^(如果|假设|假如)/;
const PAST_EXPERIENCE_CUE_RE = /(你(之前|曾经|过去|在.{0,10}[里中])?(做过|遇到过|经历过|负责|亲手)|简历|项目|课题|那次|当时)/;

// For technical/system_design/other questions, only attach personal experience if the question
// strongly overlaps a specific project/knowledge chunk (high score + multiple distinct hits).
const HIGH_OVERLAP_SCORE_THRESHOLD = 6.0;
const HIGH_OVERLAP_MIN_TERMS = 4;

export function retrieveEvidence(params: {
  question: string;
  questionType: QuestionType;
  documents: Document[];
  jobDescription?: string;
  previousQuestion?: string | null;
  topK?: number;
  maxTotalChars?: number;
}): RetrievalResult {
  const topK = params.topK ?? 3;
  const maxTotalChars = params.maxTotalChars ?? 3000;
  const candidateProfile = buildCandidateProfile(params.documents, 500);
  const jdSummary = summarizeJobDescription(params.jobDescription, 2000);

  if (!params.documents.length) {
    return { candidateProfile, jdSummary, chunks: [], totalChunkChars: 0, skippedByPolicy: false };
  }

  if (STRICT_NO_EXP_TYPES.has(params.questionType) || PROFILE_ONLY_TYPES.has(params.questionType)) {
    return { candidateProfile, jdSummary, chunks: [], totalChunkChars: 0, skippedByPolicy: true };
  }

  // Hypothetical behavioral questions ("如果...你一般怎么...") without past-experience cues
  // should answer directly with method & trade-offs instead of inventing a fictional timeline around a project.
  if (
    params.questionType === 'behavioral'
    && HYPOTHETICAL_ONLY_RE.test(params.question.trim())
    && !PAST_EXPERIENCE_CUE_RE.test(params.question)
  ) {
    return { candidateProfile, jdSummary, chunks: [], totalChunkChars: 0, skippedByPolicy: true };
  }

  const allChunks = params.documents.flatMap(doc => chunkDocument(doc));
  if (!allChunks.length) {
    return { candidateProfile, jdSummary, chunks: [], totalChunkChars: 0, skippedByPolicy: false };
  }

  const queryTokens = tokenize(params.question);
  const prevTokens = params.previousQuestion ? tokenize(params.previousQuestion) : null;
  const jdTokens = jdSummary ? tokenize(jdSummary) : null;

  const scored = allChunks
    .map(chunk => scoreChunk(chunk, queryTokens, prevTokens, jdTokens))
    .sort((a, b) => b.score - a.score);

  if (THRESHOLD_EXP_TYPES.has(params.questionType)) {
    const top = scored[0];
    const directHits = top ? top.matchedTerms.filter(t => !t.startsWith('prev:')).length : 0;
    if (!top || top.score < HIGH_OVERLAP_SCORE_THRESHOLD || directHits < HIGH_OVERLAP_MIN_TERMS) {
      return { candidateProfile, jdSummary, chunks: [], totalChunkChars: 0, skippedByPolicy: true };
    }
    // For high-overlap technical/design questions (e.g., RAG architecture matching DocMind), attach at most Top-1
    const kept = top.text.length <= maxTotalChars ? [top] : [{ ...top, text: top.text.slice(0, maxTotalChars) }];
    return {
      candidateProfile,
      jdSummary,
      chunks: kept,
      totalChunkChars: kept.reduce((sum, c) => sum + c.text.length, 0),
      skippedByPolicy: false,
    };
  }

  // project_deep, behavioral, other: pick Top-K within maxTotalChars
  const positive = scored.filter(c => c.score > 0);
  const candidates = positive.length > 0
    ? positive
    : (params.questionType === 'project_deep' || params.questionType === 'behavioral')
      ? scored.filter(c => c.docKind === 'resume').slice(0, 2)
      : [];

  const selected: ScoredChunk[] = [];
  let totalChunkChars = 0;
  for (const chunk of candidates) {
    if (selected.length >= topK) break;
    if (totalChunkChars + chunk.text.length > maxTotalChars) {
      const remaining = maxTotalChars - totalChunkChars;
      if (remaining >= 200 && selected.length === 0) {
        selected.push({ ...chunk, text: `${chunk.text.slice(0, remaining - 1)}…` });
        totalChunkChars += remaining;
      }
      continue;
    }
    selected.push(chunk);
    totalChunkChars += chunk.text.length;
  }

  return {
    candidateProfile,
    jdSummary,
    chunks: selected,
    totalChunkChars,
    skippedByPolicy: false,
  };
}
