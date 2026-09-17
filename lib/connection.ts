import { z } from 'zod';
export const connectionSchema=z.object({baseUrl:z.string().max(2048),apiKey:z.string().min(1).max(4096),model:z.string().min(1).max(120)});
export type Connection=z.infer<typeof connectionSchema>;
export function connectionUrl(value:string){
 const url=new URL(value.trim());
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw new Error('请输入不含账号、查询参数的 HTTPS 服务地址。');
 const host=url.hostname.toLowerCase();
 if(!host.includes('.')||/^[\d.]+$/.test(host)||host.includes(':')||host.endsWith('.local')||host.endsWith('.internal')||host==='localhost'||host.endsWith('.localhost'))throw new Error('请使用公网模型服务域名。');
 return url.toString().replace(/\/$/,'').replace(/\/chat\/completions$/,'');
}
