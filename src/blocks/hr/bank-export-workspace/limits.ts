/** Server limit for bank references, evidence references, reasons and the
 * profile confirmation reference (`text` in src/modules/hr/bank-export/service.ts
 * and the reopen schema in reconciliation.ts). The client must not accept
 * longer text that the server's strict parse would then reject. */
export const bankTextMax = 200;
