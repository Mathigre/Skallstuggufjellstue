import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyData,normalizeData,validateData} from '../admin/receipt-data.mjs';
const receipt=()=>({...emptyData(),vendor:'Syntetisk butikk',purchase_date:'2026-10-13',currency:'NOK',net:200,vat:40,gross:240,vat_rates:[{rate:25,net:100,vat:25,gross:125},{rate:15,net:100,vat:15,gross:115}]});
test('mixed VAT rates reconcile in øre',()=>assert.deepEqual(validateData(receipt()).errors,[]));
test('missing numbers stay unknown, never zero',()=>{assert.equal(normalizeData({}).gross,null);assert.ok(validateData({}).errors.length>=6);});
test('wrong total and wrong VAT split block approval',()=>{assert.ok(validateData({...receipt(),gross:241}).errors.length);assert.ok(validateData({...receipt(),vat_rates:[{rate:25,net:200,vat:50,gross:250}]}).errors.length);});
test('explicit rounding reconciles totals',()=>assert.deepEqual(validateData({...receipt(),rounding:0.5,gross:240.5}).errors,[]));
test('missing split blocks nonzero VAT',()=>assert.ok(validateData({...receipt(),vat_rates:[]}).errors.includes('MVA-fordeling mangler.')));
test('invalid date, nonfinite and excessive rows rejected',()=>{assert.throws(()=>normalizeData({...receipt(),purchase_date:'2026-02-30'}));assert.throws(()=>normalizeData({gross:Infinity}));assert.throws(()=>normalizeData({items:Array(151).fill({})}));});
test('zero-rated receipt can be reviewed; warnings preserve uncertainty',()=>{const d={...receipt(),net:240,vat:0,vat_rates:[],uncertainties:['Kontroller dato']};assert.deepEqual(validateData(d).errors,[]);assert.ok(validateData(d).warnings.includes('Kontroller dato'));});
// The current OCR path is local-only; provider token-cost estimation was removed.
test('local OCR fields and uncertainties are preserved without accepting provider usage or inventing amounts',()=>{
 const data=normalizeData({gross:null,uncertainties:['Kontroller OCR'],providerCost:12,usageMetadata:{promptTokenCount:1000}});
 assert.equal(data.gross,null);assert.deepEqual(data.uncertainties,['Kontroller OCR']);
 assert.ok(!('providerCost' in data));assert.ok(!('usageMetadata' in data));
});
test('rounding cannot hide inconsistent amounts or incomplete VAT rows',()=>{
 const data=validateData({...receipt(),rounding:.5,gross:240.6,vat_rates:[{rate:25,net:null,vat:25,gross:125}]});
 assert.ok(data.errors.some(x=>x.includes('summerer')||x.includes('ufullstendig')));
 assert.ok(data.errors.some(x=>x.includes('avrunding stemmer ikke')));
});
