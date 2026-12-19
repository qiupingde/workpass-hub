export function claimCurrencies(...included: string[]): string[] {
  const supported = (
    Intl as typeof Intl & { supportedValuesOf?: (key: 'currency') => string[] }
  ).supportedValuesOf?.('currency');
  return Array.from(
    new Set([
      ...(supported ?? [
        'SGD',
        'USD',
        'MYR',
        'BDT',
        'THB',
        'INR',
        'MMK',
        'CNY',
        'JPY',
        'EUR',
        'GBP',
        'AUD',
      ]),
      ...included.filter(Boolean),
    ])
  ).sort();
}
