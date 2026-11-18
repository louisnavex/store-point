// Automated custom-domain ownership verification.
//
// Follows the standard SaaS pattern used by Shopify, Google Workspace, and
// Vercel: issue a cryptographically random token per hostname, ask the customer
// to publish it as a TXT record under a service-owned prefix, then verify by
// looking the record up. Only someone who controls the DNS can make the check
// succeed. Tokens are never derived from the hostname or tenant id.

import { randomBytes } from 'node:crypto';
import { resolveTxt } from 'node:dns/promises';

export const DOMAIN_CHALLENGE_PREFIX = '_storepoint-challenge';

/** At least 192 bits of entropy, with a recognisable vendor prefix. */
export function newDomainVerificationToken(): string {
  return `storepoint-verify=${randomBytes(24).toString('hex')}`;
}

export function domainChallengeName(domain: string): string {
  return `${DOMAIN_CHALLENGE_PREFIX}.${domain}`;
}

export interface DomainTxtInstructions {
  recordType: 'TXT';
  name: string;
  value: string;
}

export function domainTxtInstructions(domain: string, token: string): DomainTxtInstructions {
  return { recordType: 'TXT', name: domainChallengeName(domain), value: token };
}

export type TxtResolver = (hostname: string) => Promise<string[][]>;

export interface DomainCheckResult {
  verified: boolean;
  found: string[];
  error: string | null;
}

/**
 * Look up the challenge TXT record and compare it to the stored token. DNS
 * failures are reported as an ordinary "not verified yet" result so the admin
 * can retry while propagation completes.
 */
export async function checkDomainTxt(
  domain: string,
  token: string,
  resolver: TxtResolver = resolveTxt,
): Promise<DomainCheckResult> {
  if (!domain || !token) {
    return { verified: false, found: [], error: 'Add a domain first.' };
  }
  try {
    const records = await resolver(domainChallengeName(domain));
    const found = records.map((chunks) => chunks.join('').trim());
    if (found.includes(token.trim())) return { verified: true, found, error: null };
    return {
      verified: false,
      found,
      error: found.length
        ? 'The TXT record exists but its value does not match the token yet.'
        : 'The TXT record was not found yet.',
    };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOTFOUND' || code === 'ENODATA') {
      return { verified: false, found: [], error: 'The TXT record was not found yet.' };
    }
    return {
      verified: false,
      found: [],
      error: `DNS lookup failed${code ? ` (${code})` : ''}. Try again in a few minutes.`,
    };
  }
}
