import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const bundlePath = fileURLToPath(new URL('../work/answer-pipeline-check.cjs', import.meta.url));
await mkdir(new URL('../work/', import.meta.url), { recursive: true });

await build({
  stdin: {
    contents: `export * from './lib/question-context';
      export * from './lib/retrieval';
      export * from './lib/answer-prompt';
      export * from './lib/answer-stream';`,
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  packages: 'external',
  outfile: bundlePath,
});

const require = createRequire(import.meta.url);
const {
  correctAsrTerms,
  mergeRecentFragments,
  detectFollowUp,
  extractBriefAnswer,
  classifyQuestion,
  prepareQuestionContext,
  chunkDocument,
  buildCandidateProfile,
  summarizeJobDescription,
  retrieveEvidence,
  resolveGenerationParams,
  createAnswerOutputGuard,
  sanitizeAnswerText,
} = require(bundlePath);

// 1. ASR terminology corrections
{
  const r1 = correctAsrTerms('瑞迪斯和卡夫卡还有麦塞扣怎么配合？');
  assert.equal(r1.text, 'Redis和Kafka还有MySQL怎么配合？');
  assert.equal(r1.corrections.length, 3);

  const r2 = correctAsrTerms('斯普林布特和瑞艾克特、维优以及K八S');
  assert.equal(r2.text, 'Spring Boot和React、Vue以及K8s');

  // Context-aware JSON/Docker rules must not misfire on names
  const r3 = correctAsrTerms('杰森去多克镇旅游');
  assert.equal(r3.text, '杰森去多克镇旅游');
  const r4 = correctAsrTerms('杰森格式和多克容器怎么部署');
  assert.equal(r4.text, 'JSON格式和Docker容器怎么部署');
}

// 2. Fragment merging (<8s same speaker, max 3 fragments; do not merge across >8s or different speakers)
{
  const base = Date.parse('2026-12-08T03:00:00.000Z');
  const t = (offsetSec, speaker, text) => ({
    id: `${offsetSec}-${speaker}`,
    speaker,
    text,
    time: new Date(base + offsetSec * 1000).toISOString(),
  });

  const merged = mergeRecentFragments('实际业务里一般怎么防？', [
    t(-20, 'interviewer', '很久以前的一个问题'),
    t(-5, 'interviewer', '那我们聊一下缓存吧，'),
    t(-2, 'interviewer', '缓存穿透、击穿和雪崩分别是什么，'),
    t(0, 'interviewer', '实际业务里一般怎么防？'),
  ]);
  assert.equal(merged.mergedCount, 3);
  assert.equal(merged.text, '那我们聊一下缓存吧，缓存穿透、击穿和雪崩分别是什么，实际业务里一般怎么防？');

  // Different speaker stops merging
  const splitSpeaker = mergeRecentFragments('怎么优化的？', [
    t(-3, 'me', '我做过数据库'),
    t(0, 'interviewer', '怎么优化的？'),
  ]);
  assert.equal(splitSpeaker.mergedCount, 1);
  assert.equal(splitSpeaker.text, '怎么优化的？');

  // Gap >= 8s stops merging
  const wideGap = mergeRecentFragments('第二个问题是什么？', [
    t(-9, 'interviewer', '第一个问题。'),
    t(0, 'interviewer', '第二个问题是什么？'),
  ]);
  assert.equal(wideGap.mergedCount, 1);
  assert.equal(wideGap.text, '第二个问题是什么？');
}

// 3. Follow-up detection & brief extraction
{
  const prev = [{
    id: 'm1',
    question: '讲一下星盾限流网关',
    answer: '## 简要回答\n我负责分布式限流和 Kafka 削峰。\n## 详细回答\n这里是很多细节。',
    source: 'AI',
    time: '2026-12-08T03:00:00.000Z',
  }];
  assert.equal(detectFollowUp('那你当时为什么选滑动窗口？', prev), true);
  assert.equal(detectFollowUp('具体说说怎么做的', prev), true);
  assert.equal(detectFollowUp('后来呢？', prev), true);
  assert.equal(detectFollowUp('HTTP 1.1 和 HTTP 2 有什么区别？', prev), false);
  assert.equal(detectFollowUp('自我介绍', prev), false);
  assert.equal(detectFollowUp('具体说说', []), false);
  assert.equal(extractBriefAnswer(prev[0].answer), '我负责分布式限流和 Kafka 削峰。');
}

// 4. Screenshot forced to coding/other
{
  assert.equal(classifyQuestion('请解答图中的算法题并分析复杂度', { hasImages: true }), 'coding');
  assert.equal(classifyQuestion('请看这张架构图', { hasImages: true }), 'other');
}

// 5. Eval benchmark routing accuracy (>= 90%)
{
  const questions = JSON.parse(await readFile(new URL('./eval/questions.json', import.meta.url), 'utf8'));
  let correct = 0;
  const misses = [];
  const base = Date.parse('2026-12-08T03:00:00.000Z');
  for (const item of questions) {
    const transcripts = Array.isArray(item.transcripts) && item.transcripts.length
      ? item.transcripts.map((t, i) => ({
        id: `${item.id}-${i}`,
        speaker: t.speaker || 'interviewer',
        text: t.text,
        time: new Date(base + (t.offsetSec || 0) * 1000).toISOString(),
      }))
      : [{ id: item.id, speaker: 'interviewer', text: item.question, time: new Date(base).toISOString() }];
    const submitted = Array.isArray(item.transcripts) && item.transcripts.length
      ? item.transcripts.at(-1).text
      : item.question;
    const previousMessages = (item.previousQA || []).map((qa, i) => ({
      id: `${item.id}-prev-${i}`,
      question: qa.question,
      answer: qa.answer,
      source: 'test',
      time: new Date(base - 60000).toISOString(),
    }));
    const prepared = prepareQuestionContext({
      question: submitted,
      transcripts,
      previousMessages,
      mode: 'interview',
      interviewMethod: 'computer',
    });
    if (prepared.questionType === item.expectedType) {
      correct++;
    } else {
      misses.push(`${item.id}: expected=${item.expectedType}, got=${prepared.questionType} (${item.question})`);
    }
    if (item.isFollowUp) {
      assert.equal(prepared.isFollowUp, true, `${item.id} should be detected as follow-up`);
      assert.ok(prepared.previousTurn?.briefAnswer, `${item.id} should carry previous briefAnswer`);
    }
    if (item.id === 'q15') {
      assert.equal(prepared.isFollowUp, false, 'q15 with unrelated history must NOT be a follow-up');
      assert.equal(prepared.previousTurn, null);
    }
    if (item.id === 'q18') {
      assert.equal(prepared.mergedFragmentCount, 3, 'q18 should merge 3 fragments');
      assert.match(prepared.normalizedQuestion, /缓存穿透/);
    }
  }
  const accuracy = correct / questions.length;
  console.log(`Routing accuracy on eval benchmark: ${correct}/${questions.length} (${(accuracy * 100).toFixed(1)}%)`);
  if (misses.length) console.log('Misses:\n' + misses.join('\n'));
  assert.ok(accuracy >= 0.9, `Routing accuracy ${(accuracy * 100).toFixed(1)}% < 90%`);
}

console.log('PASS: P1 question-context tests (ASR correction, fragment merging, follow-up detection, routing accuracy >= 90%).');

// 6. P2 retrieval tests
{
  const [resumeText, knowledgeText, jdText] = await Promise.all([
    readFile(new URL('./eval/fixtures/resume.md', import.meta.url), 'utf8'),
    readFile(new URL('./eval/fixtures/knowledge.md', import.meta.url), 'utf8'),
    readFile(new URL('./eval/fixtures/jd.md', import.meta.url), 'utf8'),
  ]);
  const docs = [
    { id: 'r1', kind: 'resume', name: '林知远简历.md', content: resumeText, tags: '', updatedAt: '2026-12-08' },
    { id: 'k1', kind: 'knowledge', name: '知识库笔记.md', content: knowledgeText, tags: '', updatedAt: '2026-12-08' },
  ];

  const chunks = docs.flatMap(d => chunkDocument(d));
  assert.ok(chunks.length >= 4, 'documents should split into multiple chunks');
  assert.ok(chunks.every(c => c.docName && c.text.length <= 820), 'each chunk stays bounded and carries docName');

  const profile = buildCandidateProfile(docs, 600);
  assert.ok(profile.length > 80 && profile.length <= 600, `candidateProfile length=${profile.length}`);
  assert.match(profile, /华东理工|岚图数科|星盾/);

  const longJd = `${jdText}\n\n${jdText}\n\n${jdText}\n\n${jdText}`;
  const jdSummary = summarizeJobDescription(longJd, 2000);
  assert.ok(jdSummary.length > 200 && jdSummary.length <= 2000, `jdSummary length=${jdSummary.length}`);

  // Technical / coding / opinion / closing skip personal chunks by policy
  for (const [q, type] of [
    ['HTTP 1.1、HTTP 2 和 HTTP 3 核心区别是什么？', 'technical'],
    ['Go 语言的 GMP 调度模型能简单讲讲吗？', 'technical'],
    ['Redis 为什么这么快啊，单线程不会卡吗？', 'technical'],
    ['请用 TypeScript 实现一个 LRU 缓存', 'coding'],
    ['代码质量和业务交付速度冲突怎么权衡？', 'opinion'],
    ['今天面试就到这里，谢谢', 'closing'],
  ]) {
    const res = retrieveEvidence({ question: q, questionType: type, documents: docs, jobDescription: jdText });
    assert.equal(res.chunks.length, 0, `${type} ("${q}") should not attach personal chunks (got ${res.chunks.map(c => c.sectionTitle).join(',')})`);
  }

  // Project deep questions retrieve exact matching chunks within 3000 chars
  const thesis = retrieveEvidence({ question: '你在硕士课题里亲手做了哪一步？', questionType: 'project_deep', documents: docs, jobDescription: jdText });
  assert.ok(thesis.chunks.length >= 1 && thesis.chunks.length <= 3);
  assert.ok(thesis.totalChunkChars <= 3000);
  assert.match(thesis.chunks[0].text, /时空图神经网络|PyTorch/);

  const bigKey = retrieveEvidence({
    question: '具体说说，你们分片成 64 个桶之后，热点数据倾斜怎么处理的？',
    questionType: 'project_deep',
    previousQuestion: '讲一下你排查 Redis 大 Key 那次线上问题',
    documents: docs,
    jobDescription: jdText,
  });
  assert.ok(bigKey.chunks.length >= 1);
  assert.match(bigKey.chunks.map(c => c.text).join('\n'), /64/);

  const conflict = retrieveEvidence({ question: '你在做项目过程中，有没有和产品经理意见不一致的时候？', questionType: 'behavioral', documents: docs, jobDescription: jdText });
  assert.ok(conflict.chunks.length >= 1);
  assert.match(conflict.chunks.map(c => c.text).join('\n'), /DocMind|产品经理/);

  console.log('PASS: P2 retrieval tests (chunking, profile <= 600, JD <= 2000, gating, top-K relevance).');
}

// 7. P3 parameter selection tests
{
  assert.deepEqual(
    resolveGenerationParams({ questionType: 'coding', answerLength: '精简', hasImages: false, translateAnswer: false, translateQuestion: false }),
    { temperature: 0.2, maxTokens: 3000 },
  );
  assert.deepEqual(
    resolveGenerationParams({ questionType: 'technical', answerLength: '标准', hasImages: false, translateAnswer: false, translateQuestion: false }),
    { temperature: 0.4, maxTokens: 1500 },
  );
  assert.deepEqual(
    resolveGenerationParams({ questionType: 'behavioral', answerLength: '精简', hasImages: false, translateAnswer: true, translateQuestion: false }),
    { temperature: 0.6, maxTokens: 1260 },
  );
  console.log('PASS: P3 generation parameter tests.');
}

// 8. P4 streaming output guard tests (delete-only, char-by-char streaming, code fence protection, zero false positives)
{
  const streamThrough = (text, step = 1) => {
    const guard = createAnswerOutputGuard();
    let out = '';
    for (let i = 0; i < text.length; i += step) {
      out += guard.push(text.slice(i, i + step));
    }
    out += guard.flush();
    return out;
  };

  // Strips lead-in line and meta-commentary sentence even when streamed 1 char at a time
  const dirty1 = '你可以这样回答：\n## 简要回答\n口语版如下：我负责网关限流。材料里没有量化结果，无法提供数字。\n## 详细回答\n根据你提供的简历，我做了分片优化。实际线上稳定运行。';
  const clean1 = streamThrough(dirty1, 1);
  assert.equal(clean1, sanitizeAnswerText(dirty1), '1-char streaming matches full-text sanitization');
  assert.doesNotMatch(clean1, /你可以这样回答|口语版如下|材料里没有|根据你提供的简历/);
  assert.match(clean1, /## 简要回答\n我负责网关限流。/);
  assert.match(clean1, /## 详细回答\n实际线上稳定运行。/);

  // Must NOT delete normal sentences containing similar words
  const safeCases = [
    '## 简要回答\n我们没有用 Redis，而是先用了本地缓存。\n## 详细回答\n当时因为并发高，我们根据业务特征把热数据放到了内存里。',
    '## 简要回答\n我负责整理产品文档，没有遇到明显的协作阻塞。\n## 详细回答\n由于上游接口还没稳定，我先用 mock 数据把联调跑通了。',
    '## 简要回答\n性能提升了【补充：具体百分比】，高峰期没有再超时。\n## 详细回答\n这个方案后来推广到了其他两个服务。',
  ];
  for (const safeText of safeCases) {
    assert.equal(streamThrough(safeText, 1), safeText, `guard must not alter normal content: ${safeText}`);
    assert.equal(streamThrough(safeText, 7), safeText);
  }

  // Preserves code blocks verbatim even if code comments mention "材料里没有"
  const withCode = '## 详细回答\n```ts\n// 材料里没有字段时返回默认值\nconst x = "你可以这样回答";\n```\n实现很简单。';
  assert.equal(streamThrough(withCode, 2), withCode, 'fenced code blocks must pass through untouched');

  // Immediate streaming without waiting for newline on normal text
  const g = createAnswerOutputGuard();
  const firstOut = g.push('## 简要回答\n先给结论🌟');
  assert.equal(firstOut, '## 简要回答\n先给结论🌟', 'normal text flushes immediately without newline stall');

  console.log('PASS: P4 streaming output guard tests (delete-only, char-split safe, code-fence safe, zero false positives).');
}
