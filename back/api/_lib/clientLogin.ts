import { createHash } from 'node:crypto';

export function clientLoginTokenId(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function canSignInClient(client: { category?: unknown; response?: unknown } | undefined): boolean {
  return client?.response === 'yes' && (client.category === 'client' || client.category === 'active');
}
