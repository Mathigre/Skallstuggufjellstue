import { netUnitPriceFromGross, VAT_TYPE_BY_KEY, formatMoney } from './pricing.mjs';

// Fiken's chart distinguishes sale of services from sale of goods and low from high VAT.
// https://kontohjelp.fiken.no/3050
// https://kontohjelp.fiken.no/3020
export const INCOME_ACCOUNT_BY_VAT = Object.freeze({ LOW:'3050', HIGH:'3020' });

// Fiken requires EXCLUSIVE VAT unit prices in øre, not inclusive booking prices.
// Preserve the quantity when the unit price can be represented exactly across the
// whole line. Otherwise export one subtotal and retain the quantity and agreed
// gross unit price in its description, so repeated øre rounding cannot change a quote.
export function invoiceLines(quote) {
  if (!quote || !Array.isArray(quote.lines)) throw new Error('Prislinjer mangler.');
  return quote.lines.map(line => {
    const vatType = VAT_TYPE_BY_KEY[line.key];
    const incomeAccount = INCOME_ACCOUNT_BY_VAT[vatType];
    if (!vatType || !incomeAccount || !Number.isSafeInteger(line.quantity) || line.quantity<1)
      throw new Error('Ugyldig bookinglinje.');
    const lineNet = netUnitPriceFromGross(line.unitPrice*line.quantity,line.key);
    const unitNet = netUnitPriceFromGross(line.unitPrice,line.key);
    const aggregate = line.quantity*unitNet!==lineNet;
    return {
      description:aggregate?`${line.label} (${line.quantity} × ${formatMoney(line.unitPrice)} inkl. mva)`:line.label,
      quantity:aggregate?1:line.quantity, unitPrice:aggregate?lineNet:unitNet, vatType, incomeAccount
    };
  });
}
