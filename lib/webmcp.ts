export function registerWorkspaceTools(read:()=>unknown,navigate:(view:string)=>void){
 const ctx=(document as unknown as {modelContext?:{registerTool:(tool:unknown,options:{signal:AbortSignal})=>void|Promise<void>}}).modelContext;
 if(!ctx?.registerTool)return()=>{};const lifecycle=new AbortController();
 const tools=[{name:'read_interview_workspace',title:'读取面试工作空间',description:'读取用户当前的面试和文档摘要，不包含简历正文。',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true,untrustedContentHint:true},execute:()=>read()},
 {name:'navigate_interview_workspace',title:'打开工作空间模块',description:'切换到指定模块；不会创建或修改记录。',inputSchema:{type:'object',properties:{view:{type:'string',enum:['dashboard','interview','written','mock','resume','knowledge','history','settings']}},required:['view'],additionalProperties:false},annotations:{readOnlyHint:false,untrustedContentHint:false},execute:(input:unknown)=>{const view=(input as {view?:string})?.view;if(!view||!['dashboard','interview','written','mock','resume','knowledge','history','settings'].includes(view))throw new Error('无效模块');navigate(view);return{view}}}];
 for(const tool of tools){try{Promise.resolve(ctx.registerTool(tool,{signal:lifecycle.signal})).catch(()=>{})}catch{}}return()=>lifecycle.abort();
}
