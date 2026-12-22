const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
function part(file,start,end){const src=read(file),i=src.indexOf(start),j=src.indexOf(end,i+1);assert.ok(i>=0&&j>i,start);return src.slice(i,j)}
const engine=read('unified-balance.js').split('function updateBalanceDisplay')[0];
const id='example',term=id+'-2023-09-01',rent='أجرة شهرية';
const payment=(amount,date,type=rent)=>({amount,date,type,driverId:id});
const history=[payment(600,'2024-04-01'),payment(75,'2024-05-01','إجازة سنوية'),{...payment(75,'2024-09-28'),contractId:term,allocationKind:'currentRent'}];
const contract=(end='2024-11-01')=>({id,contractStartDate:'2023-09-01',contractEndDate:end,contractType:'monthly',monthlyPayment:75,oldDebts:0});
const old={contractId:term,id:term+'-closure',note:'دين عقد منتهي — إنشاء تلقائي عند التسوية',originalAmount:375,contractEnd:'2024-11-01'};
const init=(extra={})=>{const c=vm.createContext({Date,...extra});c.window=c;vm.runInContext(engine,c);return c};
const c=init(),debt=(d,p)=>c.calculateDriverDebtDetailed(id,d,p);
const settle=(d,p,n)=>({...payment(n,'2024-12-14'),allocations:c.buildPaymentAllocationPlan(n,c._ubOpenForPayment(id,d,p,'2024-12-14'),null)});
test('natural expiry: original ledger is immutable; one-day correction, cancellation, replacement and excess',()=>{
 const d={...contract(),oldDebtDetails:[old]};assert.equal(debt(contract(),history).totalDebt,300);
 assert.equal(debt({...d,contractEndDate:'2024-10-31'},history).totalDebt,225);
 const a=settle(d,history,300);for(const [p,due,credit] of [[[a],0,0],[[{...a,status:'voided'}],300,0],[[{...a,status:'voided'},a],0,0],[[settle(d,history,100)],200,0],[[settle(d,history,350)],0,50]]){
 const r=debt(d,history.concat(p));assert.equal(r.totalDebt,due);assert.equal(r.driverBalance,credit);assert.equal(r.lateAmount,0);assert.equal(r.oldDebts,due)}
 assert.equal(old.originalAmount,375);assert.equal(debt(d,history.concat(a,payment(30,'2024-12-14','سداد مخالفة'))).totalDebt,30);
});
test('daily expiry: end day exclusive, prior legacy debt, implicit and allocated post-end receipts',()=>{
 const d={...contract('2023-09-11'),contractType:'daily',dailyRent:10,oldDebts:50,oldDebtDetails:[old]};const p=[payment(20,'2023-09-05','أجرة يومية'),payment(30,'2023-10-01','أجرة يومية')];
 assert.equal(debt(d,p).totalDebt,100);const x=settle(d,p,70);assert.equal(debt(d,[...p,x]).totalDebt,30);assert.equal(debt(d,[...p,x,settle(d,[...p,x],30)]).totalDebt,0);
});
test('owner, financial report, receipts and expenses agree including split receipts; no transfers, voids or leave',async()=>{
 const gPayments=[...history,settle({...contract(),oldDebtDetails:[old]},history,300),payment(30,'2024-01-01','تحصيل رسوم إقامة'),payment(50,'2024-01-01','سداد مخالفة'),payment(20,'2024-01-01','تحصيل رسوم إيداعات الرواتب'),{...payment(300,'2024-12-01'),status:'voided'}];
 const gRevenues=[{type:'تحويل من حساب رامي إلى بنك وربه',amount:900},{type:'أخرى',amount:5}],gExpenses=[{type:'صيانة',amount:40}];
 const t=init({gPayments,gExpenses,gRevenues,monthToDate:()=>true,RENT_TYPES:[rent],TRANSFER_TYPES:[],driverPayments:gPayments,revenues:gRevenues,expenses:gExpenses,getDriverInfo:()=>({name:'test'}),fetchInRange:k=>({driverPayments:gPayments,expenses:gExpenses,revenues:gRevenues})[k],summaryCards:a=>JSON.stringify(a),formatAmount:String,buildBarChart:()=>''});
 const owner='owner-dashboard.html';vm.runInContext(part(owner,'function ownerPaymentParts','function detailed(')+part(owner,'function sumRows','function priorityItems'),t);
 const s=t.cashSummary();assert.equal(s.received,1030);assert.equal(s.spent,90);assert.equal(s.net,940);assert.equal(s.income,1000);
 vm.runInContext(part('revenues.html','const REVENUE_TRANSFER_TYPES','// Display revenues including'),t);assert.equal(t.summarizeRevenueItems(t.buildRevenueItems()).total,s.received);
 vm.runInContext(part('expenses.html','const EXPENSE_TRANSFER_TYPES','function updateTotalExpenses'),t);assert.equal(t.summarizeExpenseItems(t.buildExpenseItems()).total,s.spent);
 vm.runInContext(part('reports.html','function classifyDriverPayment','function getItemDate')+part('reports.html','async function buildFinancialReport','return html;')+'return html;}',t);const html=await t.buildFinancialReport();for(const v of [1030,90,940,1000])assert.ok(html.includes('"value":"'+v+'"'));
});
test('real submit handler, monthly renewal and accrued new rent never reuse settled rent or annual leave',async()=>{
 const driver=contract(),ps=history.slice(),messages=[],els={};const field=k=>els[k]??={value:'',style:{},reset(){},addEventListener(_,cb){this.cb=cb}};
 for(const [k,value] of Object.entries({paymentDate:'2024-12-14',paymentType:rent,amount:'300',paymentAllocation:'fifo',newContractStart:'2024-11-02',newContractEnd:'2025-01-02',newContractRate:'75',newContractType:'monthly'}))field(k).value=value;
 const ref=(col,id)=>({col,id}),tx={get:async r=>({exists:r.col==='drivers',data:()=>driver}),update:(r,x)=>Object.assign(driver,x),set:(r,x)=>{if(r.col==='driverPayments')ps.push(x)}};
 const t=init({console,document:{getElementById:field},alert:m=>messages.push(m),confirm:()=>true,currentDriverId:id,currentDriver:driver,driverPayments:ps,localStorage:{getItem:()=>''},suggestedAllocationValue:'fifo',generateNextRefNum:()=> 'newRef',firebase:{firestore:{FieldValue:{serverTimestamp:()=>new Date()}},auth:()=>({currentUser:null})},db:{collection:col=>({doc:id=>ref(col,id)}),runTransaction:cb=>cb(tx)},loadDriverPayments(){},checkResidenceRenewal(){},_checkNewContractOverlap:()=>({}),newContractDriverId:id,_newContractDriver:driver,_newContractPayments:ps,allDrivers:[driver],currentUser:{name:'tester'},assertAtomicWriteLimit(){},runTransaction:(_,cb)=>cb({...tx,get:async()=>({exists:()=>true,data:()=>driver})}),doc:(_,col,id)=>ref(col,id),collection:()=>'',editHistoryData:x=>x,closeNewContractModal(){},loadDrivers(){},displayDrivers(){}});
 const f='driver-payments.html';vm.runInContext(part(f,'function _dpAmount','function onAllocationChange')+part(f,"document.getElementById('paymentForm').addEventListener",'// Initialize page'),t);
 await field('paymentForm').cb({preventDefault(){},target:{querySelector:()=>({})}});assert.equal(ps.length,4,messages.join());assert.equal(debt(driver,ps).totalDebt,0);assert.equal(driver.oldDebtDetails[0].originalAmount,300);
 vm.runInContext(part('drivers.html','window.saveNewContract =','// ===== دوال سجل العقود'),t);await t.saveNewContract();assert.equal(driver.contractStartDate.toISOString().slice(0,10),'2024-11-02',messages.join());assert.equal(debt(driver,ps).totalDebt,150);assert.equal(debt(driver,ps).oldDebts,0);assert.equal(debt(driver,ps).annualLeaveTotal,0);
});
test('renewed monthly and daily balances stay independent of earlier terms and retained credits',()=>{
 const d={...contract(),oldDebtDetails:[old]};const over=settle(d,history,350);
 const closed=c.ensureExpiredContractObligations(id,d,history,'2024-12-14');
 const next={...d,contractStartDate:'2025-01-01',contractEndDate:'2025-01-11',contractType:'daily',dailyRent:10,currentContractId:'new',oldDebtDetails:closed,
 contractHistory:[{contractId:term,startDate:d.contractStartDate,endDate:d.contractEndDate,sealed:true,carryOver:0,contractType:'monthly',monthlyPayment:75},{contractId:'new',startDate:'2025-01-01',endDate:'2025-01-11',dailyRent:10,contractType:'daily'}]};
 const result=debt(next,[...history,over]);assert.equal(result.totalDebt,50);assert.equal(result.driverBalance,50);assert.equal(result.oldDebts,0);
 assert.equal(debt(next,[...history,{...over,status:'voided'}]).totalDebt,400);
});
test('old debt without source appears separately in owner review and is never synthesized twice',()=>{
 const d={...contract(),oldDebtDetails:[old],oldDebts:55};const rows=c.ensureExpiredContractObligations(id,d,history,'2024-12-14');assert.equal(rows.length,2);
 const t=init({gPayments:history});vm.runInContext(part('owner-dashboard.html','function unverifiedDebt','function ownerDebtAuditHtml')+part('owner-dashboard.html','function detailed(d)','function getDetailedSplit'),t);
 assert.equal(t.unverifiedDebt(d),55);assert.equal(t.detailed({...d,oldDebtDetails:rows}).totalDebt,355);
});
