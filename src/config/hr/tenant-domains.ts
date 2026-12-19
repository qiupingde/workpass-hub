export const TENANT_DOMAIN_PERMISSION = 'company.domains.manage';
export const DOMAIN_CHALLENGE_TTL_MS = 24 * 60 * 60 * 1000;
export const DOMAIN_OWNERSHIP_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const DOMAIN_VERIFY_RETRY_MS = 30 * 1000;
export const DOMAIN_LIMIT_PER_COMPANY = 20;

export type TenantDomainStatus =
  | 'pending'
  | 'verified'
  | 'enabled'
  | 'disabled';
export interface TenantDomain {
  id: string;
  companyId: string;
  hostname: string;
  status: TenantDomainStatus;
  version: number;
  verificationRecord: {
    type: 'TXT';
    name: string;
    value: string;
    expiresAt: number;
  };
  verifiedAt: number | null;
  verificationExpiresAt: number | null;
  lastCheckedAt: number | null;
  lastVerificationError: string | null;
  createdAt: number;
  updatedAt: number;
}
export interface DomainAudit {
  id: string;
  hostname: string;
  action: string;
  actorUserId: string;
  recordedAt: number;
  reason: string;
}

/** Accept a DNS hostname only; URL's host parser supplies consistent IDNA normalization. */
export function normalizeTenantHostname(value: string): string {
  const input = value.trim();
  if (!input || input.length > 1024 || /[\s/:\\@?#*%\[\]]/.test(input))
    throw new Error('Enter a public hostname without a scheme, port or path.');
  let hostname: string;
  try {
    hostname = new URL(`https://${input}`).hostname
      .toLowerCase()
      .replace(/\.$/, '');
  } catch {
    throw new Error('Enter a valid public hostname.');
  }
  const labels = hostname.split('.');
  if (
    // Leave room for the _workpass-challenge label in a 253-byte DNS name.
    `_workpass-challenge.${hostname}`.length > 253 ||
    labels.length < 2 ||
    labels.some(
      (part) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)
    ) ||
    !/[a-z]/.test(labels.at(-1)!) ||
    [
      'localhost',
      'local',
      'localdomain',
      'internal',
      'intranet',
      'lan',
      'home',
      'corp',
      'test',
      'invalid',
      'example',
      'onion',
    ].includes(labels.at(-1)!) ||
    hostname === 'home.arpa' ||
    hostname.endsWith('.home.arpa') ||
    hostname.endsWith('.in-addr.arpa') ||
    hostname.endsWith('.ip6.arpa')
  )
    throw new Error('Enter a valid public hostname.');
  return hostname;
}
