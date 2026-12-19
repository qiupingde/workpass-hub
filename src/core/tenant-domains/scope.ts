import { AsyncLocalStorage } from 'node:async_hooks';

export type TenantRequestBinding = {
  companyId: string | null;
  origin: string;
  hostname: string;
  domainId?: string;
  domainVersion?: number;
  verificationExpiresAt?: number;
};

const scope = new AsyncLocalStorage<TenantRequestBinding>();

export class TenantBoundaryError extends Error {
  readonly name = 'HrError';
  constructor(
    message: string,
    public status = 403
  ) {
    super(message);
  }
}

export function getTenantRequestBinding() {
  return scope.getStore();
}

export function runWithTenantRequestBinding<T>(
  binding: TenantRequestBinding,
  callback: () => T
): T {
  return scope.run(Object.freeze({ ...binding }), callback);
}

export function assertTenantCompany(companyId: string) {
  const binding = getTenantRequestBinding();
  if (binding?.companyId && binding.companyId !== companyId)
    throw new TenantBoundaryError('This domain belongs to another company.');
}

export function assertCentralTenantEntry() {
  if (getTenantRequestBinding()?.companyId)
    throw new TenantBoundaryError(
      'Use the central application to create a company.'
    );
}
