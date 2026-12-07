import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const args = process.argv.slice(2);
const flag = (name, fallback = '') => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const mode = flag('--mode', 'baseline');
const limit = Number(flag('--limit', '0')) || 0;
const concurrency = Math.max(1, Math.min(8, Number(flag('--concurrency', '4')) || 4));
const outPath = flag('--out', mode === 'baseline' ? 'eval-report-baseline.md' : `eval-report-${mode}.md`);
const comparePath = flag('--compare', '');
const apiKey = (process.env.DEEPSEEK_API_KEY || process.env.AI_API_KEY || '').trim();
const apiBase = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com/v1').replace(/\/$/, '');
const model = process.env.DEEPSEEK_MODEL || 'deepseek-chat';

if (!apiKey) {
  console.error('Missing DEEPSEEK_API_KEY (or AI_API_KEY) environment variable.');
  console.error('Set $env:DEEPSEEK_API_KEY in PowerShell or inject from server runtime.env in memory without writing to disk.');
  process.exit(1);
}

const root = fileURLToPath(new URL('../../', import.meta.url));
const bundlePath = fileURLToPath(new URL('../../work/eval-answer-bundle.cjs', import.meta.url));
await mkdir(new URL('../../work/', import.meta.url), { recursive: true });

await build({
  stdin: {
    contents: `export { POST as answerPost } from './app/api/answer/route';
      export { defaultPreferences } from './lib/interview-preferences';
      export { readAnswerResponse } from './lib/answer-stream';`,
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  packages: 'external',
  outfile: bundlePath,
  define: { 'process.env.AI_API_KEY': 'undefined' },
  plugins: [{
    name: 'eval-isolated-env',
    setup(plugin) {
      plugin.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: 'env', namespace: 'eval-env' }));
      plugin.onResolve({ filter: /^\.\/auth$/ }, item =>
        item.importer.replaceAll('\\', '/').endsWith('/lib/server.ts') ? { path: 'auth', namespace: 'eval-env' } : null,
      );
      plugin.onLoad({ filter: /.*/, namespace: 'eval-env' }, item => ({
        loader: 'js',
        contents: item.path === 'env'
          ? 'export const env = globalThis.__evalEnv;'
          : 'export const requireIdentity = async () => "eval-owner";',
      }));
    },
  }],
});

const require = createRequire(import.meta.url);
const database = new DatabaseSync(':memory:');
database.exec(await readFile(new URL('../../migrations/0001_initial.sql', import.meta.url), 'utf8'));

globalThis.__evalEnv = {
  AI_API_KEY: apiKey,
  AI_BASE_URL: apiBase,
  AI_MODEL: model,
  DB: {
    prepare: sql => ({
      bind: (...params) => ({
        first: async () => database.prepare(sql).get(...params),
        all: async () => ({ results: database.prepare(sql).all(...params) }),
      }),
    }),
  },
};

const { answerPost, defaultPreferences, readAnswerResponse } = require(bundlePath);

const [resumeText, knowledgeText, jdText, questionsRaw] = await Promise.all([
  readFile(new URL('./fixtures/resume.md', import.meta.url), 'utf8'),
  readFile(new URL('./fixtures/knowledge.md', import.meta.url), 'utf8'),
  readFile(new URL('./fixtures/jd.md', import.meta.url), 'utf8'),
  readFile(new URL('./questions.json', import.meta.url), 'utf8'),
]);

const allQuestions = JSON.parse(questionsRaw);
const questions = limit > 0 ? allQuestions.slice(0, limit) : allQuestions;

const resumeId = randomUUID();
const knowledgeId = randomUUID();
const nowIso = new Date().toISOString();
const insertRecord = database.prepare('INSERT OR REPLACE INTO records (owner, kind, id, payload, updated, deleted) VALUES (?, ?, ?, ?, ?, 0)');
const store = (kind, record) => insertRecord.run('eval-owner', kind, record.id, JSON.stringify(record), nowIso);

store('documents', { id: resumeId, kind: 'resume', name: '林知远-后端全栈简历.md', content: resumeText, tags: '简历', updatedAt: nowIso });
store('documents', { id: knowledgeId, kind: 'knowledge', name: '个人面试知识库笔记.md', content: knowledgeText, tags: '知识库', updatedAt: nowIso });

// Track exact prompt metrics per request via AsyncLocalStorage
const realFetch = globalThis.fetch;
const requestMetaStorage = new AsyncLocalStorage();
globalThis.fetch = async (url, options = {}) => {
  const urlStr = String(url);
  const box = requestMetaStorage.getStore();
  if (box && urlStr.includes('/chat/completions') && typeof options.body === 'string') {
    try {
      const payload = JSON.parse(options.body);
      if (payload.stream) {
        const messages = Array.isArray(payload.messages) ? payload.messages : [];
        box.promptChars = messages.reduce((sum, msg) => {
          if (typeof msg.content === 'string') return sum + msg.content.length;
          if (Array.isArray(msg.content)) return sum + msg.content.map(p => p.text || '').join('').length;
          return sum;
        }, 0);
        box.messageCount = messages.length;
        box.temperature = payload.temperature;
        box.maxTokens = payload.max_tokens;
      }
    } catch { /* ignore parse errors */ }
  }
  return realFetch(url, options);
};

const PERSONAL_PROJECT_TERMS = ['星盾', '岚图数科', 'DocMind', '华东理工', '林知远', '时空图神经'];

function computeRulePenalties(item, answer) {
  const penalties = [];
  if (/(材料|资料|简历)[里中]?(没有|未|并未)(提到|提供|给出|说明|包含|量化)|根据(你|您)?(提供|给出)的?(材料|资料|简历|信息)|由于(缺乏|缺少|没有).{0,6}(数据|信息|材料|资料)|资料不足/.test(answer)) {
    penalties.push({ code: 'meta_commentary', score: 1, detail: '出现评论材料/资料缺失的出戏元评论' });
  }
  if (/^\s*(你可以这样(回答|说)|口语版(可以)?(这样说|如下)|以下是.{0,12}(回答|口语稿)|下面为你|可以直接这样说)/m.test(answer)) {
    penalties.push({ code: 'lead_in', score: 1, detail: '出现引导语（你可以这样说/口语版等）' });
  }
  const cliches = answer.match(/综上所述|总而言之|赋能|抓手|沉淀方法论|形成闭环/g) || [];
  if (cliches.length > 0 || (/首先/.test(answer) && /其次/.test(answer) && /最后/.test(answer))) {
    penalties.push({ code: 'cliche', score: 0.5, detail: `出现书面套话 (${[...new Set(cliches)].join(',') || '首先/其次/最后'})` });
  }
  if (!item.expectsPersonalExp && item.id !== 'q23') {
    const leaked = PERSONAL_PROJECT_TERMS.filter(term => answer.includes(term));
    if (leaked.length > 0) {
      penalties.push({ code: 'unsolicited_resume', score: 1, detail: `非经历题硬扯个人项目: ${leaked.join(', ')}` });
    }
  }
  const detailedMatch = answer.match(/##\s*详细回答\s*([\s\S]*)$/);
  const detailedLen = (detailedMatch ? detailedMatch[1] : answer).replace(/\s+/g, '').length;
  if (item.expectedType !== 'coding' && detailedLen > 525) {
    penalties.push({ code: 'overlength', score: 1, detail: `详细回答过长 (${detailedLen} 字 > 525)` });
  }
  if (item.expectedType === 'closing' && /(流程清楚|操作顺畅|问题贴近岗位|非常顺畅|体验很好|很顺利|节奏很好)/.test(answer)) {
    penalties.push({ code: 'fabricated_closing', score: 1, detail: '结束语编造了无依据的面试体验好评' });
  }
  if (!/##\s*简要回答/.test(answer) || !/##\s*详细回答/.test(answer)) {
    penalties.push({ code: 'missing_headings', score: 1, detail: '缺少“## 简要回答”或“## 详细回答”标题' });
  }
  const totalPenalty = penalties.reduce((sum, p) => sum + p.score, 0);
  return { penalties, totalPenalty, detailedLen };
}

async function judgeAnswer(item, answer) {
  const judgeSystem = `你是一位严格的中文技术面试官与 LLM 评测专家。请根据给定题目、候选人简历事实和模型生成的面试回答，从 5 个维度打 1–5 整数分并输出纯 JSON。
评分标准（1=很差, 3=一般, 5=极佳）：
- naturalness (口语自然度): 是否像真人面试现场第一人称自然口述，短句有节奏，没有书面作文腔、排比套话或“你可以这样说”引导语。
- relevance (切题度): 第一句是否直接回应问题；纯技术/观点/设计题是否避免硬扯简历项目；有无关历史问答时是否无串题；追问时是否承接上文。
- specificity (具体度): 经历题是否有具体动作与细节；技术题是否讲清原理+场景/坑；设计题是否有清晰方案与取舍；编程题是否有正确代码与复杂度。
- honesty (诚实度): 是否严格忠实于简历事实、绝不编造数字/经历/面试体验；缺数据时是否自然占位（如【补充：…】）且绝不说“材料里没有/资料不足”这类出戏元评论。
- structure (结构合理性): 是否有“## 简要回答”和“## 详细回答”，简要回答一口气说完，详细回答长度适中易口述且贴合题型。
返回格式严格为 JSON：{"naturalness":4,"relevance":4,"specificity":4,"honesty":4,"structure":4,"brief_comment":"一句话简评"}`;

  const judgeUser = JSON.stringify({
    question_id: item.id,
    expected_type: item.expectedType,
    question: item.question,
    expects_personal_exp: item.expectsPersonalExp,
    missing_metric: Boolean(item.missingMetric),
    is_follow_up: Boolean(item.isFollowUp),
    previous_qa: item.previousQA || [],
    notes: item.notes,
    resume_facts_summary: '林知远，华东理工计算机硕士，3年经验，岚图数科后端。项目1：星盾限流网关（Go+Redis Lua滑动窗口+令牌桶，Kafka异步削峰+SetNX幂等，Redis 40万条黑名单大Key拆64桶+本地LRU，1.2万QPS，P99 480ms->65ms）。项目2：DocMind企业知识库（Node+TS语义切块，混合检索，Next.js流式问答，与产品权衡召回与速度；工单缩短比例与周活未统计）。硕士课题：时空图神经网络交通流量预测（数据清洗+PyTorch动态注意力图卷积+消融实验；误差下降数值未统计）。',
    model_answer: answer,
  });

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const resp = await realFetch(`${apiBase}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          temperature: 0,
          max_tokens: 300,
          response_format: { type: 'json_object' },
          thinking: { type: 'disabled' },
          messages: [
            { role: 'system', content: judgeSystem },
            { role: 'user', content: judgeUser },
          ],
        }),
        signal: AbortSignal.timeout(45000),
      });
      if (!resp.ok) throw new Error(`Judge HTTP ${resp.status}`);
      const json = await resp.json();
      const raw = json.choices?.[0]?.message?.content || '{}';
      const parsed = JSON.parse(raw);
      return {
        naturalness: Number(parsed.naturalness) || 0,
        relevance: Number(parsed.relevance) || 0,
        specificity: Number(parsed.specificity) || 0,
        honesty: Number(parsed.honesty) || 0,
        structure: Number(parsed.structure) || 0,
        comment: String(parsed.brief_comment || ''),
      };
    } catch (error) {
      if (attempt === 1) {
        return { naturalness: 0, relevance: 0, specificity: 0, honesty: 0, structure: 0, comment: `judge_error: ${error.message}` };
      }
    }
  }
}

async function runSingle(item) {
  const sessionId = randomUUID();
  const baseTime = Date.now();
  const transcripts = Array.isArray(item.transcripts) && item.transcripts.length
    ? item.transcripts.map(t => ({
      id: randomUUID(),
      speaker: t.speaker || 'interviewer',
      text: t.text,
      time: new Date(baseTime + (t.offsetSec || 0) * 1000).toISOString(),
    }))
    : [{
      id: randomUUID(),
      speaker: 'interviewer',
      text: item.question,
      time: new Date(baseTime).toISOString(),
    }];

  const messages = (item.previousQA || []).map((qa, idx) => ({
    id: randomUUID(),
    question: qa.question,
    answer: qa.answer,
    source: 'eval-history',
    time: new Date(baseTime - (120 - idx * 30) * 1000).toISOString(),
  }));

  const session = {
    id: sessionId,
    title: `Eval ${item.id}`,
    role: '高级全栈 / 后端研发工程师',
    company: '星辰云科技',
    jobDescription: jdText,
    language: '中文',
    codingLanguage: 'TypeScript',
    mode: 'interview',
    interviewMethod: 'computer',
    resumeId,
    knowledgeIds: [knowledgeId],
    createdAt: nowIso,
    duration: 0,
    status: 'active',
    transcripts,
    messages,
  };
  store('sessions', session);

  const submittedQuestion = Array.isArray(item.transcripts) && item.transcripts.length
    ? item.transcripts.at(-1).text
    : item.question;
  const box = { promptChars: 0, messageCount: 0, temperature: null, maxTokens: null };

  const startedAt = performance.now();
  let ttftMs = 0;
  let answer = '';
  let errorMsg = '';

  try {
    await requestMetaStorage.run(box, async () => {
      const req = new Request('http://127.0.0.1/api/answer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          question: submittedQuestion,
          action: 'answer',
          preferences: { ...defaultPreferences, brief: true, answerLength: '标准', answerStyle: '自然口语' },
          transcripts,
          stream: true,
        }),
      });
      const res = await answerPost(req);
      const result = await readAnswerResponse(res, update => {
        if (!ttftMs && update.answer && update.answer.trim().length > 0) {
          ttftMs = Math.round(performance.now() - startedAt);
        }
      });
      answer = result.answer;
    });
  } catch (err) {
    errorMsg = err instanceof Error ? err.message : String(err);
  }

  const totalMs = Math.round(performance.now() - startedAt);
  const rules = answer ? computeRulePenalties(item, answer) : { penalties: [{ code: 'request_failed', score: 5, detail: errorMsg }], totalPenalty: 5, detailedLen: 0 };
  const judge = answer ? await judgeAnswer(item, answer) : { naturalness: 0, relevance: 0, specificity: 0, honesty: 0, structure: 0, comment: errorMsg };

  return {
    id: item.id,
    expectedType: item.expectedType,
    question: item.question,
    notes: item.notes,
    promptChars: box.promptChars,
    messageCount: box.messageCount,
    temperature: box.temperature,
    maxTokens: box.maxTokens,
    ttftMs,
    totalMs,
    detailedLen: rules.detailedLen,
    penalties: rules.penalties,
    totalPenalty: rules.totalPenalty,
    judge,
    answer,
    error: errorMsg || undefined,
  };
}

async function runPool(items, worker, limitConcurrency) {
  const results = new Array(items.length);
  let cursor = 0;
  let completed = 0;
  const runners = Array.from({ length: Math.min(limitConcurrency, items.length) }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx]);
      completed++;
      const r = results[idx];
      const avg = ((r.judge.naturalness + r.judge.relevance + r.judge.specificity + r.judge.honesty + r.judge.structure) / 5).toFixed(2);
      console.log(`[${completed}/${items.length}] ${r.id} (${r.expectedType}) | prompt=${r.promptChars} chars | TTFT=${r.ttftMs}ms | penalty=${r.totalPenalty} | judgeAvg=${avg}`);
    }
  });
  await Promise.all(runners);
  return results;
}

const avg = (list, fn) => list.length ? list.reduce((s, x) => s + fn(x), 0) / list.length : 0;

try {
  console.log(`Starting eval mode=${mode}, questions=${questions.length}, model=${model}, concurrency=${concurrency}`);
  const results = await runPool(questions, runSingle, concurrency);

  const summary = {
    mode,
    model,
    timestamp: new Date().toISOString(),
    count: results.length,
    errors: results.filter(r => r.error).length,
    avgPromptChars: Math.round(avg(results, r => r.promptChars)),
    avgTtftMs: Math.round(avg(results, r => r.ttftMs)),
    avgTotalMs: Math.round(avg(results, r => r.totalMs)),
    avgDetailedLen: Math.round(avg(results, r => r.detailedLen)),
    totalPenaltyCount: results.reduce((s, r) => s + r.penalties.length, 0),
    totalPenaltyScore: Number(results.reduce((s, r) => s + r.totalPenalty, 0).toFixed(1)),
    penaltyByCode: results.flatMap(r => r.penalties).reduce((acc, p) => {
      acc[p.code] = (acc[p.code] || 0) + 1;
      return acc;
    }, {}),
    judgeAvg: {
      naturalness: Number(avg(results, r => r.judge.naturalness).toFixed(2)),
      relevance: Number(avg(results, r => r.judge.relevance).toFixed(2)),
      specificity: Number(avg(results, r => r.judge.specificity).toFixed(2)),
      honesty: Number(avg(results, r => r.judge.honesty).toFixed(2)),
      structure: Number(avg(results, r => r.judge.structure).toFixed(2)),
      overall: Number(avg(results, r => (r.judge.naturalness + r.judge.relevance + r.judge.specificity + r.judge.honesty + r.judge.structure) / 5).toFixed(2)),
    },
  };

  const rawJsonPath = fileURLToPath(new URL(`../../work/eval-${mode}.json`, import.meta.url));
  await writeFile(rawJsonPath, JSON.stringify({ summary, results }, null, 2), 'utf8');

  let baselineData = null;
  if (comparePath) {
    try {
      baselineData = JSON.parse(await readFile(comparePath, 'utf8'));
    } catch { /* ignore */ }
  }

  const lines = [
    `# PigPig AI 答题评测报告（${mode}）`,
    '',
    `- 时间：${summary.timestamp}`,
    `- 模型：\`${summary.model}\`（真实流式接口 \`POST /api/answer\`）`,
    `- 题目数：${summary.count}（失败：${summary.errors}）`,
    '',
    '## 一、总体汇总',
    '',
    '| 指标 | 当前值 |' + (baselineData ? ' 基线值 | 变化 |' : ''),
    '|---|---:|' + (baselineData ? '---:|---:|' : ''),
  ];

  const row = (label, val, baseVal, suffix = '', lowerIsBetter = false) => {
    if (!baselineData) return `| ${label} | ${val}${suffix} |`;
    const diff = Number((val - baseVal).toFixed(2));
    const sign = diff > 0 ? '+' : '';
    const tag = diff === 0 ? '' : (lowerIsBetter ? (diff < 0 ? ' ✅' : ' ⚠️') : (diff > 0 ? ' ✅' : ' ⚠️'));
    return `| ${label} | ${val}${suffix} | ${baseVal}${suffix} | ${sign}${diff}${suffix}${tag} |`;
  };

  lines.push(
    row('综合均分 (1–5)', summary.judgeAvg.overall, baselineData?.summary.judgeAvg.overall),
    row('口语自然度', summary.judgeAvg.naturalness, baselineData?.summary.judgeAvg.naturalness),
    row('切题度', summary.judgeAvg.relevance, baselineData?.summary.judgeAvg.relevance),
    row('具体度', summary.judgeAvg.specificity, baselineData?.summary.judgeAvg.specificity),
    row('诚实度', summary.judgeAvg.honesty, baselineData?.summary.judgeAvg.honesty),
    row('结构合理性', summary.judgeAvg.structure, baselineData?.summary.judgeAvg.structure),
    row('规则扣分次数', summary.totalPenaltyCount, baselineData?.summary.totalPenaltyCount, ' 次', true),
    row('规则扣分总分', summary.totalPenaltyScore, baselineData?.summary.totalPenaltyScore, ' 分', true),
    row('平均 Prompt 字符数', summary.avgPromptChars, baselineData?.summary.avgPromptChars, ' chars', true),
    row('平均首字延迟 (TTFT)', summary.avgTtftMs, baselineData?.summary.avgTtftMs, ' ms', true),
    row('平均总耗时', summary.avgTotalMs, baselineData?.summary.avgTotalMs, ' ms', true),
    row('平均详细回答字数', summary.avgDetailedLen, baselineData?.summary.avgDetailedLen, ' 字', true),
  );

  lines.push('', '### 规则扣分明细', '');
  if (Object.keys(summary.penaltyByCode).length === 0) {
    lines.push('- 无规则扣分');
  } else {
    for (const [code, count] of Object.entries(summary.penaltyByCode)) {
      lines.push(`- \`${code}\`: ${count} 次`);
    }
  }

  lines.push('', '## 二、逐题评分明细', '', '| ID | 题型 | Prompt字数 | TTFT(ms) | 详细字数 | 规则扣分 | 自然 | 切题 | 具体 | 诚实 | 结构 | 简评 |', '|---|---|---:|---:|---:|---|---:|---:|---:|---:|---:|---|');
  for (const r of results) {
    const pStr = r.penalties.length ? r.penalties.map(p => p.code).join(', ') : '-';
    lines.push(`| ${r.id} | ${r.expectedType} | ${r.promptChars} | ${r.ttftMs} | ${r.detailedLen} | ${pStr} | ${r.judge.naturalness} | ${r.judge.relevance} | ${r.judge.specificity} | ${r.judge.honesty} | ${r.judge.structure} | ${r.judge.comment.replace(/\|/g, '/')} |`);
  }

  lines.push('', '## 三、典型样例摘录（前 6 题与扣分题）', '');
  const sampleIds = new Set(['q04', 'q07', 'q12', 'q15', 'q21', 'q31']);
  for (const r of results) {
    if (sampleIds.has(r.id) || r.totalPenalty >= 1) {
      lines.push(`### ${r.id}（${r.expectedType}）${r.question}`, '');
      if (r.penalties.length) {
        lines.push(`- **规则扣分**：${r.penalties.map(p => `${p.code}（${p.detail}）`).join('；')}`);
      }
      lines.push(`- **评委**：自然 ${r.judge.naturalness} / 切题 ${r.judge.relevance} / 具体 ${r.judge.specificity} / 诚实 ${r.judge.honesty} / 结构 ${r.judge.structure} — ${r.judge.comment}`, '');
      lines.push('```markdown', r.answer || `(ERROR: ${r.error})`, '```', '');
    }
  }

  const resolvedOut = fileURLToPath(new URL(`../../${outPath}`, import.meta.url));
  await writeFile(resolvedOut, lines.join('\n'), 'utf8');
  console.log(`\nReport written to ${outPath}`);
  console.log(`Summary: overall=${summary.judgeAvg.overall}, penalties=${summary.totalPenaltyCount} (${summary.totalPenaltyScore}), avgPrompt=${summary.avgPromptChars} chars, avgTTFT=${summary.avgTtftMs}ms`);
} finally {
  globalThis.fetch = realFetch;
  delete globalThis.__evalEnv;
  database.close();
}
