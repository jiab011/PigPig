import type { Session } from './types';
export function practiceAnswer(question: string, session: Session, action: string) {
  if (action === 'feedback' || session.mode === 'written') return practiceOutline(question, session, action);
  const english = session.language === 'English';
  let spoken = english
    ? 'My view is [a conclusion that directly answers the question], mainly because [your actual reason].'
    : '我的观点是[直接回应问题的结论]，主要依据是[你的真实理由]。';
  if (/自我介绍|介绍自己|tell me about yourself|introduce yourself/i.test(question)) spoken = english
    ? `Hello, I'm [name], with experience in [relevant area]. I'm interested in the ${session.role} role because [your actual motivation].`
    : `您好，我是[姓名]，主要专注于[相关领域]。我希望应聘${session.role}，因为[你的真实动机]。`;
  else if (/项目|挑战|困难|失败|project|challenge|failure/i.test(question)) spoken = english
    ? 'In [a real project], I was responsible for [your role]. I addressed [the actual issue] through [your actions], resulting in [a verifiable outcome].'
    : '在[真实项目]中，我负责[个人职责]。针对[实际问题]，我采取了[实际行动]，最终取得了[可核实的结果]。';
  else if (/评价.*面试|面试.*(体验|评价)|感谢.*参加|interview experience|feedback.*interview|thank you.*interview/i.test(question)) return english
    ? '## Brief answer\nThank you for arranging this interview and for your time.\n\n## Detailed answer\nThank you for arranging this interview. My main feedback is [your actual experience or suggestion]. Thank you for listening.\n\n### Practice notes\nThis is a fixed practice template. Describe only what actually happened. If you have no specific feedback, the brief thanks can stand alone; do not invent interruptions, recognition errors, or claims about scoring.'
    : '## 简要回答\n感谢您安排这次面试，也感谢您耐心听我分享。\n\n## 详细回答\n感谢您安排这次面试。关于这次体验，我想反馈的是[你的实际感受或建议]。谢谢您听取我的反馈。\n\n### 补充思路\n这是固定练习模板。没有具体意见时，可以仅使用简短致谢；请只补充真实发生的体验，不编造卡顿、识别错误、被打断的次数，也不推测评价是否影响评分。';
  return english
    ? `## Brief answer\n${spoken}\n\n## Detailed answer\n${spoken}\n\n### Practice notes\n${practiceOutline(question, session, action)}`
    : `## 简要回答\n${spoken}\n\n## 详细回答\n${spoken}\n\n### 补充思路\n${practiceOutline(question, session, action)}`;
}

function practiceOutline(question:string,session:Session,action:string){
 if(session.language==='English')return `Practice outline · ${session.role}\n\nThis is a reusable practice framework, not a personalized AI response.\n\n1. Give a direct answer to “${question}”.\n2. Describe one real situation and the task you owned.\n3. Explain your actions and why you chose them.\n4. Share a verifiable result and what you learned.\n\nUse facts from your own experience. Connect a model service for tailored responses.`;
 if(action==='feedback')return `练习检查清单 · ${session.role}\n\n以下为固定的自查框架，并非模型对你回答的评分。\n\n01 先说结论\n检查第一句话是否直接回应问题，避免背景铺垫太长。\n\n02 用事实支撑\n把“我们做了什么”改成“我负责什么、采取了什么行动”。如果有可核实的指标，补充前后对比。\n\n03 说清取舍\n解释你为什么选择这条路径，以及考虑过哪些替代方案。\n\n04 回到岗位\n用一句话说明这段经历如何帮助你胜任${session.role}。\n\n建议把回答控制在 2–3 分钟，再尝试一次。配置 AI 服务后，可根据你的实际回答生成具体反馈。`;
 if(/自我介绍|介绍自己/.test(question))return `自我介绍 · 90 秒表达框架\n\n01 我的背景（15 秒）\n“您好，我是[姓名]，目前专注于[领域]，希望应聘${session.role}。”\n\n02 与岗位相关的经历（45 秒）\n挑选一段最相关的真实经历，说明项目目标、你的职责、关键行动和可核实的结果。\n“在[项目]中，我负责[具体职责]。针对[问题]，我采取了[行动]，最终实现[真实结果]。”\n\n03 我能带来的价值（20 秒）\n围绕岗位最重要的两项能力，总结你已经证明的优势。\n\n04 为什么选择这次机会（10 秒）\n结合${session.company||'目标公司'}的业务与个人成长方向说明动机。\n\n使用时请用真实经历替换方括号内容；这是一份练习模板。`;
 if(/项目|挑战|困难|失败/.test(question))return `项目经历 · STAR 表达框架\n\nS — 背景\n用两句话交代项目目标、业务场景与主要约束。\n\nT — 任务\n明确你本人负责的部分，区分个人贡献和团队成果。\n\nA — 行动\n按“发现问题 → 分析原因 → 方案对比 → 执行验证”说明你做了什么。选择 1–2 个与${session.role}最相关的技术或业务细节。\n\nR — 结果\n引用真实可核实的指标；没有数值时，描述具体的交付物和实际影响，不编造提升比例。\n\n可能的追问\n• 为什么不用另一种方案？\n• 如果再做一次，你会改进什么？\n• 哪个环节最能体现你的个人贡献？\n\n以上为练习框架，接入 AI 后可结合你的简历生成具体建议。`;
 if(session.mode==='written')return `笔试题 · 解题检查清单\n\n题目：${question}\n\n1. 澄清输入、输出与约束\n先确认数据范围、边界情况和需要返回的结果。\n\n2. 先给出可行解\n用一个最小例子验证直观做法，再分析时间和空间复杂度。\n\n3. 讨论优化\n检查是否存在重复计算、可复用状态，或更合适的数据结构。\n\n4. 验证边界\n考虑空输入、重复元素、最大规模和异常值。\n\n这是固定的解题框架，不是此题的计算答案。接入模型后可获得具体解析；图片题需要支持视觉的模型。`;
 return `回答准备 · ${session.role}\n\n问题：${question}\n\n01 先给结论\n用一句话直接回答问题，表明核心观点。\n\n02 展开两到三个要点\n围绕岗位要求说明依据，避免堆砌泛泛而谈的形容词。\n\n03 补充真实例子\n从自己的经历中选择一个与问题直接相关的例子，说清你的行动和结果。\n\n04 简短收束\n回扣问题，说明这段经历和${session.role}的关联。\n\n可练习的追问\n“有没有具体事例？” “如何验证结果？” “有什么可以改进？”\n\n这是通用练习模板，并未对问题进行模型推理。连接 AI 服务后可生成具体回答。`;
}
