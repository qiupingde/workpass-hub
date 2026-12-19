export const phoneError = 'Use 6 or more digits and only phone characters (maximum 30 characters).';

export function validContactPhone(value: string) {
  return !value || (value.length <= 30 && /^[+0-9 ().-]+$/.test(value) && value.replace(/\D/g, '').length >= 6);
}
