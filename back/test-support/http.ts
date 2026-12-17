import type { VercelRequest, VercelResponse } from '@vercel/node';

export function createRequest(options: Partial<VercelRequest> = {}) {
  const request = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: {},
    ...options,
  } as VercelRequest;

  const sent = { status: 200, body: undefined as unknown, headers: new Map<string, string>() };
  const response = {
    status(code: number) {
      sent.status = code;
      return response;
    },
    json(body: unknown) {
      sent.body = body;
      return response;
    },
    end() {
      return response;
    },
    setHeader(name: string, value: string) {
      sent.headers.set(name.toLowerCase(), value);
      return response;
    },
  } as unknown as VercelResponse;

  return { request, response, sent };
}
