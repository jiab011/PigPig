import { z } from 'zod';
import { authenticatedAccount, changeAccount, login, logout, sessionCookie } from '@/lib/auth';
import { failure, HttpError, mutationGuard } from '@/lib/server';

const credentials = z.object({ username: z.string().trim().min(1).max(64), password: z.string().min(1).max(256) });
const headers = { 'Cache-Control': 'no-store' };
export async function GET(request: Request) {
  try { const user = await authenticatedAccount(request); return Response.json({ username: user.username, passwordChanged: !!user.changed }, { headers }); }
  catch (error) { return failure(error); }
}
export async function POST(request: Request) {
  try {
    mutationGuard(request);
    const parsed = credentials.safeParse(await request.json());
    if (!parsed.success) throw new HttpError('请输入用户名和密码。');
    const result = await login(request, parsed.data.username, parsed.data.password);
    return Response.json({ username: result.username, passwordChanged: result.passwordChanged }, { headers: { ...headers, 'Set-Cookie': sessionCookie(request, result.value) } });
  } catch (error) { return failure(error); }
}
export async function DELETE(request: Request) {
  try { mutationGuard(request); await logout(request); return Response.json({ ok: true }, { headers: { ...headers, 'Set-Cookie': sessionCookie(request, '', 0) } }); }
  catch (error) { return failure(error); }
}
export async function PATCH(request: Request) {
  try {
    mutationGuard(request);
    const parsed = z.object({ username: z.string().trim().min(1).max(64), currentPassword: z.string().min(1).max(256), newPassword: z.string().min(6).max(256) }).safeParse(await request.json());
    if (!parsed.success) throw new HttpError('用户名不能为空，新密码至少 6 位。');
    await changeAccount(request, parsed.data.username, parsed.data.currentPassword, parsed.data.newPassword);
    return Response.json({ ok: true }, { headers: { ...headers, 'Set-Cookie': sessionCookie(request, '', 0) } });
  } catch (error) { return failure(error); }
}
