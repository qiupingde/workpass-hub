export type LeaveSourceCashState = {
  record: {
    amount: string;
    date: string;
    method: 'cash' | 'bank_transfer' | 'other';
    reference: string;
    reason: string;
    confirmed: boolean;
  };
  reversal: { id: string; date: string; reason: string; confirmed: boolean };
};
export const emptyLeaveSourceCashState = (): LeaveSourceCashState => ({
  record: {
    amount: '',
    date: '',
    method: 'bank_transfer',
    reference: '',
    reason: '',
    confirmed: false,
  },
  reversal: { id: '', date: '', reason: '', confirmed: false },
});
type RecordUpdate =
  | {
      type: 'record.update';
      field: 'amount' | 'date' | 'reference' | 'reason';
      value: string;
    }
  | { type: 'record.method'; value: 'cash' | 'bank_transfer' | 'other' }
  | { type: 'record.confirm'; value: boolean };
type ReverseUpdate =
  | { type: 'reversal.open'; id: string }
  | { type: 'reversal.update'; field: 'date' | 'reason'; value: string }
  | { type: 'reversal.confirm'; value: boolean };
export type LeaveSourceCashAction =
  | RecordUpdate
  | ReverseUpdate
  | { type: 'reset' }
  | { type: 'reset-confirmations' };
/** Each confirmation is bound to the values of its own action only. */
export function leaveSourceCashReducer(
  state: LeaveSourceCashState,
  action: LeaveSourceCashAction
): LeaveSourceCashState {
  switch (action.type) {
    case 'record.update':
      return {
        ...state,
        record: {
          ...state.record,
          [action.field]: action.value,
          confirmed: false,
        },
      };
    case 'record.method':
      return {
        ...state,
        record: { ...state.record, method: action.value, confirmed: false },
      };
    case 'record.confirm':
      return { ...state, record: { ...state.record, confirmed: action.value } };
    case 'reversal.open':
      return {
        ...state,
        reversal: { id: action.id, date: '', reason: '', confirmed: false },
      };
    case 'reversal.update':
      return {
        ...state,
        reversal: {
          ...state.reversal,
          [action.field]: action.value,
          confirmed: false,
        },
      };
    case 'reversal.confirm':
      return {
        ...state,
        reversal: { ...state.reversal, confirmed: action.value },
      };
    case 'reset-confirmations':
      return {
        ...state,
        record: { ...state.record, confirmed: false },
        reversal: { ...state.reversal, confirmed: false },
      };
    case 'reset':
      return emptyLeaveSourceCashState();
  }
}
export type AdjustmentView = 'list' | 'detail' | 'new' | 'leave-source';
export function adjustmentNavVariant(
  view: AdjustmentView,
  tab: 'list' | 'new' | 'leave-source'
): 'default' | 'outline' {
  return (tab === 'list' ? view === 'list' || view === 'detail' : view === tab)
    ? 'default'
    : 'outline';
}
