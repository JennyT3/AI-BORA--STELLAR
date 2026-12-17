import { createHash } from 'node:crypto';

/**
 * The ProposalRegistry contract stores a `client_email` string on a public
 * ledger, where it can never be deleted. Store a SHA-256 of the normalised
 * email instead of the address itself: it still lets us match a record to a
 * known client off-chain, without publishing personal data.
 */
export function hashEmailForChain(email: string): string {
  const normalized = String(email).trim().toLowerCase();
  return 'sha256:' + createHash('sha256').update(normalized).digest('hex');
}
