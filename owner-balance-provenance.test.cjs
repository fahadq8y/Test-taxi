const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const core=require('./owner-balance-provenance.js');
const audit=require('./owner-driver-tabs.js');
const engine=vm.createContext({console});
vm.runInContext(fs.readFileSync(path.join(__dirname,'unified-balance.js'),'utf8'),engine);
const calculate=engine.calculateDriverDebtDetailed;
test('provenance preserves authoritative engine output including clamped total and credit',()=>{
  const driver={id:'d',oldDebts:10};
  const payments=[{id:'p',driverId:'d',type:'دين قديم',amount:20}];
  const expected=calculate(driver.id,driver,payments);
  const {result}=core.model(driver,payments,calculate);
  for(const k of core.components.concat('totalDebt'))assert.equal(result[k],expected[k]);
  assert.equal(result.totalDebt,0);
  assert.equal(result.driverBalance,10);
});
test('mixed allocations list one parent, obligations retain opening and remaining from engine',()=>{
  const driver={id:'d',oldDebtDetails:[{id:'o',contractId:'c',originalAmount:100}]};
  const payments=[{id:'p',driverId:'d',type:'دفعة مختلطة',amount:50,allocations:[
    {allocationKind:'oldDebt',obligationId:'o',amount:30},
    {allocationKind:'currentRent',contractId:'c',amount:20}
  ]}];
  const {result}=core.model(driver,payments,calculate);
  assert.equal(result.oldDebts,70);
  assert.equal(result.oldDebtDetails[0].originalAmount,100);
  assert.equal(result.oldDebtDetails[0].derivedPaidAmount,30);
  assert.equal(result.oldDebtDetails[0].remainingAmount,70);
  assert.equal(core.sourceRecords('oldDebts','d',payments).length,1);
  assert.equal(core.sourceRecords('lateAmount','d',payments).length,1);
});
test('fines include charges and collections, exclude voided and unrelated drivers',()=>{
  const payments=[
    {id:'a',driverId:'d',type:'سداد مخالفة',amount:40},
    {id:'b',driverId:'d',type:'تحصيل مخالفة',amount:15},
    {id:'c',driverId:'d',type:'سداد مخالفة',amount:100,status:'voided'},
    {id:'z',driverId:'other',type:'سداد مخالفة',amount:200}
  ];
  assert.equal(core.model({id:'d'},payments,calculate).result.violations,25);
  assert.deepEqual(core.sourceRecords('violations','d',payments).map(p=>p.id),['a','b']);
});
test('missing engine is explicit failure, not fabricated balances',()=>{
  assert.throws(()=>core.model({id:'d'},[],null),/محرك/);
  assert.throws(()=>core.model({id:'d'},[],()=>({})),/صالحة/);
});
test('readable allocations preserve stored amounts and collapse technical references',()=>{
  const html=core.allocationHtml({allocations:[
    {allocationKind:'oldDebt',amount:30,obligationId:'secret-o'},
    {allocationKind:'currentRent',amount:20,contractId:'secret-c'}
  ]},[{id:'secret-o'}]);
  const visible=html.replace(/<details>[\s\S]*?<\/details>/g,'');
  assert.match(visible,/سداد دين قديم/);
  assert.match(visible,/بند الدين القديم 1/);
  assert.match(visible,/إيجار العقد/);
  assert.match(visible,/العقد المرتبط/);
  assert.doesNotMatch(visible,/secret-o|secret-c|allocationKind/);
  assert.match(html,/secret-o/);
  assert.match(core.allocationHtml({amount:20}),/لا توجد تخصيصات/);
  assert.equal(core.contractPeriod({contractId:'not-a-date'}),'فترة العقد غير مسجلة');
  assert.match(core.contractPeriod({contractStart:'2025-01-01',contractEnd:'2025-02-01'}),/فترة العقد:/);
});
test('monitor four classes and review filter work independently of financial calculation',()=>{
  const events=[
    {id:'1',recordType:'driverPayment'},
    {id:'2',action:'endContract'},
    {id:'3',recordType:'ownerNote'},
    {id:'4',recordType:'user',changes:{}}
  ];
  assert.deepEqual(events.map(audit.monitorCategory),['payments','debt','nonfinancial','nonfinancial']);
  assert.equal(audit.monitorRows(events,{category:'payments',decision:'clarification'},()=> 'clarification').length,1);
});
test('monitor classification has predictable precedence without interpreting amount deltas as debt',()=>{
  assert.equal(audit.monitorCategory({recordType:'driverPayments',changes:[{field:'amount',oldValue:20,newValue:10}]}),'payments');
  assert.equal(audit.monitorCategory({recordType:'revenues',changes:[{field:'amount',oldValue:20,newValue:10}]}),'operations');
  assert.equal(audit.monitorCategory({recordType:'expenses'}),'operations');
  assert.equal(audit.monitorCategory({recordType:'driverPayments',changes:[{field:'oldDebts',oldValue:20,newValue:10}]}),'debt');
  assert.equal(audit.monitorCategory({recordType:'revenues',debtBefore:20,debtAfter:10}),'debt');
  assert.equal(audit.monitorCategory({recordType:'drivers',action:'endContract'}),'debt');
  assert.equal(audit.monitorCategory({recordType:'ownerFollowup',changes:[{field:'promisedAmount',newValue:30}]}),'nonfinancial');
  assert.equal(audit.monitorCategory({recordType:'ownerNote',changes:[{field:'oldDebts',newValue:30}]}),'nonfinancial');
  assert.equal(audit.monitorCategory({recordType:'transfer',changes:[{field:'amount',newValue:30}]}),'nonfinancial');
  assert.equal(audit.monitorCategory({recordType:'driver',action:'transferStatus'}),'nonfinancial');
  assert.equal(audit.monitorCategory({recordType:'unknown',changes:[{field:'amount',newValue:30}]}),'nonfinancial');
});