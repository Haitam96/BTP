export class ApiError extends Error { constructor(public status: number, message: string, public details?: any) { super(message); } }

async function req<T = any>(method: string, url: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, credentials: 'same-origin', headers: { 'x-requested-with': 'pilotage' } };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) { init.body = JSON.stringify(body); (init.headers as any)['content-type'] = 'application/json'; }
  const r = await fetch(url, init);
  const ct = r.headers.get('content-type') ?? '';
  const data = ct.includes('json') ? await r.json() : await r.text();
  if (!r.ok) throw new ApiError(r.status, (data as any)?.error ?? `Erreur ${r.status}`, (data as any)?.details);
  return data as T;
}
export const api = {
  get: <T = any>(u: string) => req<T>('GET', u),
  post: <T = any>(u: string, b?: unknown) => req<T>('POST', u, b ?? {}),
  patch: <T = any>(u: string, b?: unknown) => req<T>('PATCH', u, b ?? {}),
  del: <T = any>(u: string) => req<T>('DELETE', u),
  upload: <T = any>(u: string, fd: FormData) => req<T>('POST', u, fd),
};

let currentPid = 0;
export const setPid = (p: number) => { currentPid = p; };
export const P = (path: string) => `/api/p/${currentPid}${path}`;
export const R = (res: string, rest = '') => P(`/r/${res}${rest}`);
