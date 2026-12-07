import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = new URL('../work/interview-check.cjs', import.meta.url);
await mkdir(new URL('../work/', import.meta.url), { recursive: true });
await build({
  stdin: {
    contents: `export { POST as answerPost } from './app/api/answer/route';
      export { POST as refinePost } from './app/api/transcript/refine/route';
      export { defaultPreferences, preferencesSchema, matchesVoiceTrigger, answerInstructions } from './lib/interview-preferences';
      export { TranscriptAccumulator, TranscriptDelivery, mergeTranscriptSegments } from './lib/transcript';
      export { splitDesktopAnswer } from './lib/desktop-overlay';
      export { readAnswerResponse } from './lib/answer-stream';
      export { default as Workspace, latestVoiceQuestion } from './app/interview-workspace';
      export { default as Settings } from './app/interview-settings';`,
    resolveDir: root, loader: 'ts',
  },
  bundle: true, platform: 'node', format: 'cjs', packages: 'external', outfile: fileURLToPath(output), jsx: 'automatic',
  define: { 'process.env.AI_API_KEY': 'undefined' },
  plugins: [{ name: 'isolated-data', setup(builder) {
    builder.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: 'env', namespace: 'test-data' }));
    builder.onResolve({ filter: /^\.\/auth$/ }, args => args.importer.replaceAll('\\', '/').endsWith('/lib/server.ts') ? { path: 'auth', namespace: 'test-data' } : null);
    builder.onLoad({ filter: /.*/, namespace: 'test-data' }, args => ({
      loader: 'js', contents: args.path === 'env' ? 'export const env=globalThis.__interviewTestEnv;' : 'export const requireIdentity=async()=> "test-owner";',
    }));
  } }],
});

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const database = new DatabaseSync(':memory:');
database.exec(await readFile(new URL('../migrations/0001_initial.sql', import.meta.url), 'utf8'));
globalThis.__interviewTestEnv = {
  AI_API_KEY: 'test-key-not-a-secret', AI_BASE_URL: 'https://model.example/v1', AI_MODEL: 'test-model',
  DB: {
    prepare: sql => ({ bind: (...args) => ({
      first: async () => database.prepare(sql).get(...args),
      all: async () => ({ results: database.prepare(sql).all(...args) }),
    }) }),
  },
};
const { answerPost, refinePost, defaultPreferences, preferencesSchema, matchesVoiceTrigger, answerInstructions, TranscriptAccumulator, TranscriptDelivery, mergeTranscriptSegments, Workspace, latestVoiceQuestion, Settings, splitDesktopAnswer, readAnswerResponse } = require(fileURLToPath(output));
const resumeId = randomUUID();
const knowledgeId = randomUUID();
const deletedId = randomUUID();
const session = { id: randomUUID(), title: '检查面试', role: '软件工程师', company: '测试公司', language: '中文', codingLanguage: 'Python', mode: 'interview', interviewMethod: 'computer', resumeId, knowledgeIds: [knowledgeId, deletedId], createdAt: new Date().toISOString(), duration: 0, status: 'active', transcripts: [], messages: [{ id: randomUUID(), question: '上一个问题', answer: '上一个回答', source: 'test', time: new Date().toISOString() }] };
const transcript = (speaker, text) => ({ id: randomUUID(), speaker, text, time: new Date().toISOString() });
const insertRecord = database.prepare('INSERT OR REPLACE INTO records (owner, kind, id, payload, updated, deleted) VALUES (?, ?, ?, ?, ?, ?)');
const store = (kind, record, owner = 'test-owner', deleted = 0) => insertRecord.run(owner, kind, record.id, JSON.stringify(record), session.createdAt, deleted);
for (const document of [
  { id: resumeId, kind: 'resume', name: '测试简历', content: '真实经历：完成检索项目', tags: '', updatedAt: session.createdAt },
  { id: knowledgeId, kind: 'knowledge', name: '检索项目笔记', content: '项目基准标记为 KBASE-37', tags: '', updatedAt: session.createdAt },
  { id: randomUUID(), kind: 'knowledge', name: '无关项目笔记', content: '另一项目标记为 UNLINKED-81', tags: '', updatedAt: session.createdAt },
]) store('documents', document);
store('documents', { id: deletedId, name: '删除的知识资料', content: 'DELETED-17' }, 'test-owner', 1);
store('documents', { id: knowledgeId, name: '其他工作区资料', content: 'OTHER-OWNER-29' }, 'other-owner');
let upstream;
let upstreamFailure;
let streamFixture;
let correctionResult = { text: '请介绍一下 React 的虚拟 DOM。', confidence: 'high', reason: '修正技术术语并补全断句' };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (upstreamFailure) throw upstreamFailure;
  upstream = { url, options, body: JSON.parse(options.body) };
  const isCorrection = upstream.body.messages?.[0]?.content?.includes('实时面试语音转写纠错器');
  if (upstream.body.stream && streamFixture) return streamFixture();
  return Response.json({ choices: [{ message: { content: isCorrection ? JSON.stringify(correctionResult) : '## 简要回答\n核心结论\n## 详细回答\n具体步骤' } }] });
};
function call(route, path, body) {
  store('sessions', session);
  return route(new Request(`http://127.0.0.1/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: session.id, ...body }) }));
}
const request = body => call(answerPost, 'answer', { question: '请分析时间复杂度', ...body });
const refine = body => call(refinePost, 'transcript/refine', { text: '请介绍下瑞艾克特的虚你 DOM', speaker: 'interviewer', recent: [], ...body });

try {
  assert.equal(matchesVoiceTrigger('嗯，我想 一 想。', defaultPreferences.keywords), true);
  assert.equal(matchesVoiceTrigger('LET ME THINK...', defaultPreferences.keywords), true);
  assert.equal(matchesVoiceTrigger('我负责的是数据库设计', defaultPreferences.keywords), false);
  assert.equal(matchesVoiceTrigger('我想想', []), false);
  assert.equal(preferencesSchema.parse({ fontSize: '大号', autoAnswer: true }).voiceTrigger, false, 'new captures do not enable removed microphone triggers');
  assert.equal(preferencesSchema.parse({ fontSize: '大号' }).sentencePauseMs, 1400, 'old preferences receive the safer sentence pause default');
  const migratedTranslations = preferencesSchema.parse({ translateQuestion: true, translateAnswer: true, translationLanguage: 'English' });
  assert.equal(migratedTranslations.questionTranslationLanguage, 'English');
  assert.equal(migratedTranslations.answerTranslationLanguage, 'English');
  const phoneQuestions = [transcript('phone', '较早的一条手机通话'), transcript('phone', '最近的一条手机通话')];
  assert.equal(latestVoiceQuestion(phoneQuestions, 'phone'), '最近的一条手机通话');
  assert.equal(latestVoiceQuestion([transcript('me', '我的回答'), transcript('interviewer', '最近的电脑面试问题')], 'computer'), '最近的电脑面试问题');
  assert.deepEqual(splitDesktopAnswer('## 简要回答\n先给结论\n## 详细回答\n再给步骤'), {
    preview: '先给结论', details: '## 详细回答\n再给步骤',
  });
  assert.deepEqual(splitDesktopAnswer('## 简要回答\n'), { preview: '', details: '' }, 'a streamed heading does not flash as answer text');
  assert.deepEqual(splitDesktopAnswer('## 简略'), { preview: '', details: '' });
  assert.deepEqual(splitDesktopAnswer('## Detailed answer\nFirst I check the inputs.\n### Practice notes\nAdd a real example.'), {
    preview: 'First I check the inputs.', details: '',
  });
  assert.deepEqual(splitDesktopAnswer('## 详细回答\n```text\n## 此行是代码\n```\n### 补充思路\n检查输入'), {
    preview: '```text\n## 此行是代码\n```', details: '',
  });
  assert.deepEqual(splitDesktopAnswer('简短结论\n\n第二段解释\n  #### 补充思路 ###\n不要显示'), { preview: '简短结论', details: '第二段解释' });
  assert.deepEqual(splitDesktopAnswer('## 简要回答\n先给结论\n## 详细回答\n~~~text\n### 补充思路\n这行属于代码\n~~~\n### 补充思路\n不要显示'), {
    preview: '先给结论', details: '## 详细回答\n~~~text\n### 补充思路\n这行属于代码\n~~~',
  });
  assert.deepEqual(splitDesktopAnswer('旧记录第一段\r\n\r\n旧记录第二段'), { preview: '旧记录第一段', details: '旧记录第二段' });
  assert.equal(mergeTranscriptSegments(['请介绍一下', '你最有挑战的项目']), '请介绍一下你最有挑战的项目');
  assert.equal(mergeTranscriptSegments(['Tell me', 'about yourself']), 'Tell me about yourself');
  const sentence = new TranscriptAccumulator();
  assert.equal(sentence.add('请介绍一下'), '请介绍一下');
  assert.equal(sentence.preview('你最有挑战的项目'), '请介绍一下你最有挑战的项目');
  assert.equal(sentence.take('你最有挑战的项目'), '请介绍一下你最有挑战的项目');
  assert.equal(sentence.pending, false);

  const firstFragment = transcript('interviewer', '先问数据库');
  const secondFragment = transcript('interviewer', '再问索引');
  const received = [];
  const deliver = fragment => received.push(fragment.text);
  const delivery = new TranscriptDelivery();
  let finishFirst;
  const slowerCorrection = new Promise(resolve => { finishFirst = resolve; });
  delivery.enqueue(firstFragment, deliver, slowerCorrection);
  delivery.enqueue(secondFragment, deliver, Promise.resolve({ ...secondFragment, text: '再问复合索引' }));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(received, [], 'a later correction cannot overtake an earlier fragment');
  finishFirst({ ...firstFragment, text: '先问关系型数据库' });
  await delivery.ready();
  assert.deepEqual(received, ['先问关系型数据库', '再问复合索引']);
  const fallback = new TranscriptDelivery(20);
  fallback.enqueue(firstFragment, deliver, new Promise(() => {}));
  fallback.enqueue(secondFragment, deliver);
  await fallback.ready();
  assert.deepEqual(received.slice(-2), [firstFragment.text, secondFragment.text], 'a stalled correction delivers raw text and releases later fragments');

  const preferences = { ...defaultPreferences, answerLength: '详细', answerStyle: 'STAR 结构', followQuestion: true, translateQuestion: true, translateAnswer: true, questionTranslationLanguage: 'English', answerTranslationLanguage: '日本語' };
  let response = await request({ question: '请解释 HTTP 1.1 和 HTTP 2 的核心区别是什么？', preferences, transcripts: [transcript('interviewer', '如何优化查询？'), transcript('me', '我做过数据库索引优化。')] });
  assert.equal(response.status, 200);
  assert.equal(upstream.options.redirect, 'manual');
  assert.equal(upstream.body.messages.length, 3, 'new prompt uses [fixed system, session system, user]');
  const fixedSystem = upstream.body.messages[0].content;
  const sessionSystem = upstream.body.messages[1].content;
  const userPrompt = upstream.body.messages[2].content;
  const allSystem = `${fixedSystem}\n${sessionSystem}`;
  for (const text of ['Python', 'STAR 结构', '问题翻译', '答案翻译', 'English', '日本語', '跟随本次问题', '真实经历：完成检索项目']) assert.ok(sessionSystem.includes(text), `missing session prompt context: ${text}`);
  assert.ok(!allSystem.includes('候选人：我做过数据库索引优化。') && !userPrompt.includes('候选人：我做过数据库索引优化。'), 'computer answers exclude candidate microphone transcripts');
  assert.match(sessionSystem, /第一部分必须是“## 简要回答”/);
  assert.match(fixedSystem, /第一人称“我”/);
  assert.match(sessionSystem, /在简要回答和详细回答之后输出“## 问题翻译”/, 'translation must not displace the spoken answer');
  assert.match(allSystem, /没有依据时不编造顺畅、卡顿、识别错误/, 'experience feedback must remain grounded');
  const detailedOnly = answerInstructions({ ...defaultPreferences, brief: false, answerLength: '精简' }, 'English');
  assert.match(detailedOnly, /第一部分必须是“## 详细回答”，不要额外给简要回答/);
  assert.match(detailedOnly, /答案使用English/);
  assert.match(detailedOnly, /约 120 字/);
  assert.ok(!userPrompt.includes('<承接上一题>'), 'non-follow-up technical question does not inject previous turn');
  assert.doesNotMatch(userPrompt, /KBASE-37/, 'generic technical question does not drag in unrelated project notes');

  // Project-specific question retrieves linked knowledge & excludes unlinked/deleted/other-owner docs
  response = await request({ question: '能详细讲讲你负责的检索项目基准吗？' });
  assert.equal(response.status, 200);
  const projectUser = upstream.body.messages[2].content;
  assert.match(projectUser, /检索项目笔记/);
  assert.match(projectUser, /KBASE-37/);
  assert.doesNotMatch(`${upstream.body.messages[1].content}\n${projectUser}`, /UNLINKED-81|DELETED-17|OTHER-OWNER-29/);

  // Follow-up question carries only the previous turn summary inside <承接上一题> (not multi-turn messages)
  response = await request({ question: '具体说说为什么这么做？' });
  assert.equal(response.status, 200);
  assert.equal(upstream.body.messages.length, 3);
  assert.match(upstream.body.messages[2].content, /<承接上一题>[\s\S]*上一个问题[\s\S]*上一个回答[\s\S]*<\/承接上一题>/);

  const otherSession = { ...session, id: randomUUID(), resumeId: '', knowledgeIds: [], messages: [], transcripts: [] };
  store('sessions', otherSession);
  response = await request({ sessionId: otherSession.id });
  assert.equal(response.status, 200);
  assert.doesNotMatch(`${upstream.body.messages[1].content}\n${upstream.body.messages[2].content}`, /KBASE-37|UNLINKED-81|真实经历：完成检索项目/);
  assert.match(upstream.body.messages[1].content, /表达风格为自然口语/, 'an omitted preferences object still receives nested defaults');
  assert.equal(upstream.body.messages.length, 3, 'other sessions keep clean 3-message structure without inherited history');
  assert.doesNotMatch(upstream.body.messages[2].content, /上一个问题|上一个回答/);

  response = await request({ action: 'feedback', question: '我的回答：我负责检索项目。' });
  assert.equal(response.status, 200);
  assert.match(upstream.body.messages[1].content, /详细回答先给出完整改写示例，再用“### 改进建议”给出具体反馈和一条追问/);

  session.interviewMethod = 'phone';
  response = await request({ question: '最近的一条手机通话', transcripts: phoneQuestions });
  assert.equal(response.status, 200);
  assert.ok(upstream.body.messages[1].content.includes('手机面试（面试猪运行于手机，仅采集手机麦克风中的对话）'), 'missing phone interview method');
  assert.ok(upstream.body.messages[2].content.includes('手机端面试对话（单麦克风）：最近的一条手机通话'), 'missing phone transcript context');
  session.interviewMethod = 'computer';

  response = await refine({ recent: [transcript('interviewer', '我们继续聊前端。'), transcript('me', '好的。')] });
  assert.equal(response.status, 200);
  let correction = await response.json();
  assert.equal(correction.changed, true);
  assert.equal(correction.text, '请介绍一下 React 的虚拟 DOM。');
  assert.equal(upstream.options.redirect, 'manual');
  assert.equal(upstream.body.max_tokens, 220);
  assert.equal(upstream.body.temperature, 0);
  assert.match(upstream.body.messages[0].content, /不得添加原话没有表达的新事实/);
  const correctionContext = JSON.parse(upstream.body.messages[1].content);
  for (const text of ['软件工程师', '真实经历：完成检索项目', '面试官：我们继续聊前端。', '上一个问题', '请介绍下瑞艾克特的虚你 DOM']) assert.ok(JSON.stringify(correctionContext).includes(text), `missing correction context: ${text}`);
  assert.match(correctionContext.documents, /KBASE-37/);
  assert.doesNotMatch(correctionContext.documents, /UNLINKED-81|DELETED-17|OTHER-OWNER-29/);
  assert.equal(JSON.stringify(correctionContext).includes('上一个回答'), false, 'transcript cleanup does not resend long generated answers');

  session.interviewMethod = 'phone';
  response = await refine({ speaker: 'phone', text: '最近的一条手机通话', recent: phoneQuestions });
  assert.equal(response.status, 200);
  const phoneCorrectionContext = JSON.parse(upstream.body.messages[1].content);
  assert.equal(phoneCorrectionContext.interview_method, '手机面试，面试猪运行于手机，仅采集手机麦克风');
  assert.match(phoneCorrectionContext.current_speaker, /手机端面试对话中的当前说话人/);
  session.interviewMethod = 'computer';

  // Hold the upstream open: the first answer must reach the UI before the
  // model's final frame, including UTF-8 characters split across HTTP chunks.
  let provider;
  const encoder = new TextEncoder();
  const delta = text => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\r\n\r\n`;
  streamFixture = () => new Response(new ReadableStream({ start(controller) { provider = controller; } }), { headers: { 'Content-Type': 'text/event-stream' } });
  response = await request({ stream: true });
  assert.match(response.headers.get('content-type'), /application\/x-ndjson/);
  assert.equal(upstream.body.stream, true);
  let first;
  const firstReceived = new Promise(resolve => { first = resolve; });
  const updates = [];
  const consuming = readAnswerResponse(response, value => { updates.push(value); first(); });
  void consuming.catch(() => {});
  const initial = encoder.encode(delta('## 简要回答\n先给结论🌟'));
  for (const byte of initial) provider.enqueue(Uint8Array.of(byte));
  let firstTimer;
  await Promise.race([firstReceived, new Promise((_, reject) => { firstTimer = setTimeout(() => reject(Error('First answer was buffered until model completion')), 2000); })]).finally(() => clearTimeout(firstTimer));
  assert.equal(updates.at(-1).answer, '## 简要回答\n先给结论🌟');
  provider.enqueue(encoder.encode(': keepalive\n\n' + delta('\n## 详细回答\n再给步骤') + 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'));
  provider.close();
  const streamed = await consuming;
  assert.equal(streamed.answer, '## 简要回答\n先给结论🌟\n## 详细回答\n再给步骤');
  assert.equal(streamed.source, 'AI · test-model');
  assert.equal(upstream.options.signal.aborted, true, 'finished streams release their upstream controller');

  streamFixture = () => new Response(new ReadableStream({ start(controller) { controller.enqueue(encoder.encode(delta('只有半段'))); controller.close(); } }), { headers: { 'Content-Type': 'text/event-stream' } });
  response = await request({ stream: true });
  await assert.rejects(readAnswerResponse(response, () => {}), /中断|尚未保存/, 'truncated streams cannot be persisted as completed answers');

  streamFixture = () => new Response(new ReadableStream({ start(controller) { provider = controller; } }), { headers: { 'Content-Type': 'text/event-stream' } });
  response = await request({ stream: true });
  const reader = response.body.getReader();
  await reader.read();
  await reader.cancel();
  assert.equal(upstream.options.signal.aborted, true, 'closing the client cancels model generation');
  provider.close();
  streamFixture = undefined;
  response = await request({ stream: true });
  assert.match((await readAnswerResponse(response, () => {})).answer, /核心结论/, 'JSON-only providers and older servers remain compatible');

  correctionResult = { text: '模型猜测的一整段新问题和答案', confidence: 'low', reason: '不可靠猜测' };
  response = await refine({ text: '声音太吵没听清' });
  correction = await response.json();
  assert.equal(correction.changed, false, 'low-confidence rewrites keep the original ASR text');
  assert.equal(correction.text, '声音太吵没听清');

  upstreamFailure = Object.assign(new Error('request timed out'), { name: 'TimeoutError' });
  response = await refine({ text: '超时也要立刻保留这句话' });
  correction = await response.json();
  assert.equal(response.status, 200, 'correction timeout is a successful raw-transcript fallback');
  assert.equal(correction.fallback, true);
  assert.equal(correction.text, '超时也要立刻保留这句话');
  assert.match(correction.reason, /超过 7 秒/);
  upstreamFailure = undefined;

  const image = 'data:image/png;base64,aGVsbG8=';
  response = await request({ images: [image, image, image, image], preferences: { ...defaultPreferences, screenshotPreference: '说明空间复杂度' } });
  assert.equal(response.status, 200);
  const content = upstream.body.messages.at(-1).content;
  assert.equal(content.filter(part => part.type === 'image_url').length, 4);
  assert.match(content[0].text, /说明空间复杂度/);
  assert.match(content[0].text, /以本次图片中的题目为准/);
  assert.match(content[0].text, /近期语音转写只作为背景/);
  assert.equal((await request({ images: [image, image, image, image, image] })).status, 400);
  assert.equal((await request({ transcripts: [transcript('unknown', '文字')] })).status, 400);
  session.status = 'complete';
  assert.equal((await request({})).status, 400);
  session.status = 'ready';
  globalThis.__interviewTestEnv.AI_API_KEY = '';
  response = await request({});
  assert.match((await response.json()).source, /练习示例/);
  response = await request({ question: '感谢您参加本场 AI 面试，请评价本次面试体验。' });
  const practiceEvaluation = await response.json();
  assert.match(practiceEvaluation.answer, /^## 简要回答\n感谢您安排这次面试/);
  assert.ok(practiceEvaluation.answer.indexOf('## 简要回答') < practiceEvaluation.answer.indexOf('### 补充思路'));
  assert.equal(practiceEvaluation.answer.includes('中间有两次'), false, 'practice feedback does not fabricate interview problems');
  assert.equal((await request({ images: [image] })).status, 503);
  response = await refine({ text: '没有模型时保留原文' });
  correction = await response.json();
  assert.equal(correction.changed, false);
  assert.equal(correction.text, '没有模型时保留原文');

  const settingsMarkup = renderToStaticMarkup(React.createElement(Settings, { inline: true, value: defaultPreferences, onChange() {}, model: 'deepseek-custom', onModelSettings() {} }));
  for (const label of ['面试内容字号', '立即应用于问题、转写和答案', '分句停顿', '1.4 秒', '灵敏', '标准', '稳健', '答案语言跟随问题', '截屏自动答题', '多图截屏答题', 'deepseek-custom']) assert.ok(settingsMarkup.includes(label));
  assert.ok(!settingsMarkup.includes('语音触发答题'), 'removed microphone triggering has no inactive settings');
  const phoneSettings = renderToStaticMarkup(React.createElement(Settings, { inline: true, mode: 'phone', value: defaultPreferences, onChange() {}, model: 'deepseek-custom', onModelSettings() {} }));
  assert.ok(phoneSettings.includes('双方发言都可能触发'));
  assert.ok(!phoneSettings.includes('语音触发答题'));
  const mockSettings = renderToStaticMarkup(React.createElement(Settings, { inline: true, mode: 'mock', aiReady: false, value: defaultPreferences, onChange() {}, model: '练习示例', onModelSettings() {} }));
  assert.ok(mockSettings.includes('固定练习示例'));
  assert.ok(!mockSettings.includes('截屏自动答题'));
  assert.ok(!mockSettings.includes('自动答题'));
  session.interviewMethod = 'computer';
  session.transcripts = [{ ...transcript('interviewer', '请介绍一下 React 的虚拟 DOM。'), originalText: '请介绍下瑞艾克特的虚你 DOM', correction: 'corrected', correctionNote: '修正技术术语' }];
  const workspaceMarkup = renderToStaticMarkup(React.createElement(Workspace, { visible: true, session, documents: [], connection: null, asrConnection: null, asrMode: null, aiReady: true, preferences: defaultPreferences, onPreferences() {}, onUpdate: async () => true, onStatus: async () => true, onExit() {}, onModelSettings() {}, onExport() {} }));
  for (const label of ['系统音频 · 面试官', '仅识别面试官', 'AI 已纠错', '查看原始识别', 'Ctrl + Enter', '上一条回答', '下一条回答', '上一个回答']) assert.ok(workspaceMarkup.includes(label));
  assert.equal(workspaceMarkup.includes('id="room-input"'), false, 'live interview does not render the manual question composer');
  assert.equal(workspaceMarkup.includes('突发情况或文字问题'), false, 'live interview does not reserve space for the old fallback prompt');
  assert.ok(!workspaceMarkup.includes('麦克风 · 我'), 'computer interviews never render microphone capture');
  const largeWorkspaceMarkup = renderToStaticMarkup(React.createElement(Workspace, { visible: true, session, documents: [], connection: null, asrConnection: null, asrMode: null, aiReady: true, preferences: { ...defaultPreferences, fontSize: '大号' }, onPreferences() {}, onUpdate: async () => true, onStatus: async () => true, onExit() {}, onModelSettings() {}, onExport() {} }));
  for (const marker of ['data-font-size="大号"', '--answer-font-size:22px', '--transcript-font-size:19px', '--room-content-font-size:17px', '--room-meta-font-size:14px']) assert.ok(largeWorkspaceMarkup.includes(marker), `large font setting is not applied: ${marker}`);
  const phoneSession = { ...session, interviewMethod: 'phone', transcripts: [{ ...transcript('phone', '最近的手机面试问题'), correction: 'unchanged' }] };
  const phoneMarkup = renderToStaticMarkup(React.createElement(Workspace, { visible: true, session: phoneSession, documents: [], connection: null, asrConnection: null, asrMode: 'aliyun', aiReady: true, preferences: defaultPreferences, onPreferences() {}, onUpdate: async () => true, onStatus: async () => true, onExit() {}, onModelSettings() {}, onExport() {} }));
  for (const label of ['手机面试', '手机麦克风 · 面试对话', '最近的手机面试问题', 'Ctrl + Enter', '调整实时对话与回答区域的高度']) assert.ok(phoneMarkup.includes(label), `missing phone workspace label: ${label}`);
  assert.equal(phoneMarkup.includes('id="room-input"'), false, 'phone interview does not render the manual question composer');
  const mockSession = { ...session, mode: 'mock', status: 'active', messages: [], transcripts: [] };
  const mockMarkup = renderToStaticMarkup(React.createElement(Workspace, { visible: true, session: mockSession, documents: [], connection: null, asrConnection: null, asrMode: null, aiReady: true, preferences: defaultPreferences, onPreferences() {}, onUpdate: async () => true, onStatus: async () => true, onExit() {}, onModelSettings() {}, onExport() {} }));
  assert.ok(mockMarkup.includes('id="room-input"'), 'mock interview keeps the candidate answer composer');
  assert.ok(mockMarkup.includes('在这里输入你的回答'), 'mock interview keeps its answer guidance');
  assert.ok(mockMarkup.includes('获取反馈'));
  assert.ok(!mockMarkup.includes('拍照或上传图片'));
  assert.ok(workspaceMarkup.includes('使用客户端可以在电脑面试时启用「悬浮窗」功能开启神隐'));
  assert.ok(workspaceMarkup.includes('下载客户端'));
  assert.ok(!phoneMarkup.includes('下载客户端'));
  const emptyPhoneSession = { ...phoneSession, messages: [], transcripts: [] };
  const emptyPhoneMarkup = renderToStaticMarkup(React.createElement(Workspace, { visible: true, session: emptyPhoneSession, documents: [], connection: null, asrConnection: null, asrMode: 'aliyun', aiReady: true, preferences: defaultPreferences, onPreferences() {}, onUpdate: async () => true, onStatus: async () => true, onExit() {}, onModelSettings() {}, onExport() {} }));
  for (const label of ['手机浏览器中使用本页面', '允许手机麦克风', '快答会读取最近一条转写']) assert.ok(emptyPhoneMarkup.includes(label), `missing empty phone workspace guidance: ${label}`);
  assert.equal(phoneMarkup.includes('手机浏览器中使用本页面'), false, 'phone guidance is hidden once the conversation starts');
  assert.equal(phoneMarkup.includes('系统音频 · 面试官'), false, 'phone mode renders only the microphone source');
  console.log('PASS: buffered sentence merging and adjustable pauses, computer/phone interview modes, latest-message quick answer selection, voice triggers, contextual transcript correction and safe fallback, per-source context, resume and answer history, model instructions, screenshots, validation, practice fallback, and server-rendered workspaces.');
} finally {
  globalThis.fetch = realFetch;
  delete globalThis.__interviewTestEnv;
  database.close();
}
