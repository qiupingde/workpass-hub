import { HrError } from '../core';

/** A read-only preview was stopped before a complete result could be returned. */
export class PayrollImportCapacityError extends HrError {
  readonly reasonCode = 'payroll_import_capacity';

  constructor(message: string) {
    super(message, 409);
  }
}
