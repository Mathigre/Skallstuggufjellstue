import test from 'node:test';
import assert from 'node:assert/strict';
import {parseReceiptText} from '../admin/receipt-ocr.mjs';
test('extract explicit amounts and date without inventing merchant or VAT split',()=>{
 const d=parseReceiptText('Fiktiv butikk\nDato: 2026-10-13\nNetto 200,00\nMVA 40,00\nTOTAL NOK 240,00');
 assert.equal(d.gross,240);assert.equal(d.net,200);assert.equal(d.vat,40);assert.equal(d.purchase_date,'2026-10-13');assert.equal(d.currency,'NOK');assert.equal(d.vendor,null);assert.deepEqual(d.vat_rates,[]);
});
test('ambiguous totals and dates remain blank',()=>{
 const d=parseReceiptText('TOTAL 100,00\nTOTAL 200,00\n01.01.2026\n02.01.2026');assert.equal(d.gross,null);assert.equal(d.purchase_date,null);
});
test('VAT percentage lines never become total VAT',()=>assert.equal(parseReceiptText('MVA 25% netto 100,00 MVA 25,00').vat,null));
test('thousands separators and missing data',()=>{assert.equal(parseReceiptText('TOTAL NOK 1 240,50').gross,1240.5);assert.equal(parseReceiptText('uklar tekst').gross,null);});
test('raw OCR does not populate notes and unusable dates ignored',()=>{assert.equal(parseReceiptText('a'.repeat(10000)).notes,null);assert.equal(parseReceiptText('31.02.2026').purchase_date,null);});

test('purchase VAT table corroborates total without including loyalty benefits',()=>{
 const d=parseReceiptText('Fiktiv Handel SA\nOra.nr 938 786 054 MVA\n14.09.2026\nTotalt (3 Artikler) 250.00\nTotalbeløp: NOK 1250,00\nMVA-arunnlag. MVA-% MVA Sum\n1000.00 25% 250.00 1250". 00\nSpart 37.50\nUtbytte MVA-grunnlag MVA-% MVA Sum\n30.00 25% 7.50 37.50');
 assert.equal(d.vendor,'Fiktiv Handel SA');assert.equal(d.organization_number,'938786054');assert.equal(d.purchase_date,'2026-09-14');assert.equal(d.gross,1250);assert.equal(d.net,1000);assert.equal(d.vat,250);assert.equal(d.vat_rates.length,1);assert.equal(d.notes,null);
});
test('unreconciled VAT or loyalty table cannot resolve conflicting totals',()=>{
 for(const section of ['MVA-grunnlag MVA-% MVA Sum\n1000,00 25% 240,00 1250,00','Spart 1250,00\nUtbytte MVA-grunnlag MVA-% MVA Sum\n1000,00 25% 250,00 1250,00']){
 assert.equal(parseReceiptText('TOTAL 250,00\nTOTAL 1250,00\n'+section).gross,null);
 }
});
test('receipt summary columns are separate amounts, never concatenated',()=>{
 const d=parseReceiptText('21.07.25 13:37\nSUM 845,53 194,67 1040,20\nTotalbeløp: NOK 1040,20');
 assert.equal(d.purchase_date,'2025-07-21');assert.equal(d.net,845.53);assert.equal(d.vat,194.67);assert.equal(d.gross,1040.2);
});
test('OCR spaces in decimals and repeated same totals are accepted',()=>{
 const d=parseReceiptText('TOTAL 1 040, 20\nTOTAL 1040.20\n21 07.25 13:37\n21°07 2025 13:37');assert.equal(d.gross,1040.2);assert.equal(d.purchase_date,'2025-07-21');
});
test('incorrect summary arithmetic never populates net and VAT',()=>{
 const d=parseReceiptText('SUM 846,53 194,67 1040,20\nTotalbelep: NOK 1040.20');assert.equal(d.net,null);assert.equal(d.vat,null);assert.equal(d.gross,1040.2);
});
test('mixed VAT table must reconcile rates, rows and receipt total',()=>{
 const d=parseReceiptText('Mva% Grunnlag Mva Totalt\n0,00 28,00 0,00 28,00\n15,00 97,13 14,57 111,70\n25,00 720,40 180,10 900,50\nSUM 845,53 194,67 1040,20');
 assert.equal(d.vat_rates.length,3);assert.equal(d.gross,1040.2);
 const bad=parseReceiptText('Mva% Grunnlag Mva Totalt\n25,00 720,40 180,10 300,50\nTOTAL 1040,20');assert.deepEqual(bad.vat_rates,[]);
});
test('header supplier and checksum, invalid phone dates ignored',()=>{
 const d=parseReceiptText('NG Butikk AS\nDRG.NR. 879 447 232 MVA\nTLF: 35 02 90 70\n21 07.25 13:37\nBANK 1040,20');assert.equal(d.vendor,'NG Butikk AS');assert.equal(d.organization_number,'879447232');assert.equal(d.purchase_date,'2025-07-21');
 assert.equal(parseReceiptText('ORG.NR 879 447 233').organization_number,null);
});
test('summary does not override conflicting explicit totals',()=>{
 assert.equal(parseReceiptText('TOTAL 100,00\nTOTAL 200,00\nSUM 80,00 20,00 100,00').gross,null);
});
test('terminal receipt has day-first hyphen date and VAT before net',()=>{
 const d=parseReceiptText('Tiger AS Raglamyr Veiservice\nDato 11-06-2017 18:25\nTOTAL NOK 424,47\nMVA% MVA + Netto = Totalt\nMVA 2 25,0% 84,89 339,58 424,47\nORG:916759541');
 assert.equal(d.purchase_date,'2017-06-11');assert.equal(d.vendor,'Tiger AS Raglamyr Veiservice');assert.equal(d.net,339.58);assert.equal(d.vat,84.89);assert.deepEqual(d.vat_rates,[{rate:25,net:339.58,vat:84.89,gross:424.47}]);
});
test('included VAT is verified, clipped decimals are never completed by guessing',()=>{
 const d=parseReceiptText('Dato: 07.07.2013\nTotal 524,00\nHerav 25% (524,00) 104,80\nMidlertidig kvittering');assert.equal(d.net,419.2);assert.equal(d.vat,104.8);assert.equal(d.vat_rates.length,1);assert.ok(d.uncertainties.some(s=>s.includes('midlertidig')));
 assert.equal(parseReceiptText('Total 524,00\nHerav 25% (524,00) 104,8').vat,null);
 assert.equal(parseReceiptText('Total 524,00\nHerav 25% (524,00) 114,80').vat,null);
});
test('sparse total label can precede amount, but incomplete amounts stay blank',()=>{
 assert.equal(parseReceiptText('Total\nNOK 524,00').gross,524);assert.equal(parseReceiptText('Total\n524,0').gross,null);assert.equal(parseReceiptText('Contactless\nPIN OK').payment_method,'Kort');
});

test('an explicit VAT row that fails reconciliation must not be replaced by a guessed split',()=>{
 for(const text of [
 'TOTAL NOK 125,00\nMVA Grunnlag MVA Totalt\n25% 100,00 24,00 125,00',
 'TOTAL NOK 125,00\nMVA Grunnlag MVA-% MVA Sum\n100,00 25% 24,00 125,00',
 'TOTAL NOK 200,00\nMVA Grunnlag MVA Totalt\n25% 100,00 25,00 125,00'
 ]){const d=parseReceiptText(text);assert.equal(d.net,null);assert.equal(d.vat,null);assert.deepEqual(d.vat_rates,[]);}
});
test('a known gross alone cannot turn a loyalty table into purchase VAT',()=>{
 const d=parseReceiptText('TOTAL NOK 125,00\nSpart 10,00\nUtbytte MVA-grunnlag MVA-% MVA Sum\n100,00 25% 25,00 125,00');
 assert.deepEqual(d.vat_rates,[]);assert.equal(d.net,null);assert.equal(d.vat,null);
});
test('organization label confusion is tolerated only on the same line with a valid checksum',()=>{
 assert.equal(parseReceiptText('ORG: 916759541').organization_number,'916759541');
 assert.equal(parseReceiptText('ORG.NR 916759542').organization_number,null);
 assert.equal(parseReceiptText('ORG.NR\nTLF 916759541').organization_number,null);
});
test('explicit net subtotal and gross total reconcile one explicit VAT rate and amount',()=>{
 const d=parseReceiptText('FIKTIV TESTKVITTERING\nIKKE ET EKTE BILAG\nDemo Butikk (TEST)\nDato: 24.12.2026\nKvittering: ONYX-241226\nVare Beløp\nTestvare 1 125,00\nTestvare 2 250,00\nSum ekskl. mva 300,00\nMVA 25% 75,00\nTOTAL NOK 375,00\nKORT — FIKTIV BETALING\nIngen regnskapsføring');
 assert.equal(d.net,300);assert.equal(d.vat,75);assert.equal(d.gross,375);assert.equal(d.currency,'NOK');assert.equal(d.purchase_date,'2026-12-24');assert.equal(d.payment_method,'Kort');
 assert.deepEqual(d.vat_rates,[{rate:25,net:300,vat:75,gross:375}]);assert.equal(d.vendor,null);
});
test('an explicit rate with contradictory amounts, more than one rate, or no independent net is not inferred',()=>{
 for(const text of [
  'Sum ekskl. MVA 300,00\nMVA 25% 74,00\nTOTAL NOK 375,00',
  'Sum ekskl. MVA 300,00\nMVA 15% 75,00\nTOTAL NOK 375,00',
  'Sum ekskl. MVA 300,00\nMVA 25% 75,00\nMVA 15% 45,00\nTOTAL NOK 375,00',
  'MVA 25% 75,00\nTOTAL NOK 375,00',
  'Sum ekskl. MVA 300,00\nMVA 25% 75,0\nTOTAL NOK 375,00',
  'Sum ekskl. MVA 300,00\nMVA 25% 75,00\nTOTAL NOK 375,00\nTOTAL NOK 400,00'
 ]){const d=parseReceiptText(text);assert.equal(d.vat,null);assert.deepEqual(d.vat_rates,[]);}
});
test('explicit VAT subtotal does not override true total',()=>{
 const d=parseReceiptText('Sum ekskl. mva 300,00\nSum MVA 75,00\nTOTAL NOK 375,00');
 assert.equal(d.net,300);assert.equal(d.vat,75);assert.equal(d.gross,375);
});

test('live receipt form uses the same conservative OCR parser as the tests', async ()=>{
 const {readFile}=await import('node:fs/promises');
 const live=await readFile(new URL('../admin/kvitteringer-fikenready.js',import.meta.url),'utf8');
 assert.match(live,/import \{parseReceiptText\} from '\.\/receipt-ocr\.mjs\?/);
 assert.match(live,/function parseReceiptTextWithFallback\(text\)\{return parseReceiptText\(text\);\}/);
});
