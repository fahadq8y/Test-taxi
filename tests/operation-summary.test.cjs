const test=require('node:test');
const assert=require('node:assert/strict');
const audit=require('../audit-history.js');
const ledger=require('../history-ledger.js');
const owner=require('../owner-driver-tabs.js');
test('changes hide additions; clarification requires explicit owner decision; all retains every record',()=>{
  const rows=['create','add','addUser','newContract','edit','delete','void','restore','reversal','transferStatus','unknown'].map(action=>({id:action,action}));
  const decisions=e=>e.id==='create'?'clarification':'pending';
  assert.deepEqual(owner.monitorRows(rows,{view:'changes'},decisions).map(e=>e.id),['edit','delete','void','restore','reversal','transferStatus','unknown']);
  assert.deepEqual(owner.monitorRows(rows,{view:'clarification'},decisions).map(e=>e.id),['create']);
  assert.equal(owner.monitorRows(rows,{view:'all'},decisions).length,rows.length);
  assert.equal(owner.monitorRows(rows,{view:'clarification'},()=> 'pending').length,0);
  for(const row of rows)assert.equal(audit.isAddition(row),['create','add','addUser','newContract'].includes(row.action));
});
const added={action:'create',recordType:'expense',editedBy:'المحاسب',fullSnapshotAfter:{amount:84,type:'مصاريف إيداعات الرواتب',description:'إيداع في البنك للرواتب',refNum:'EXP-DEMO'}};
test('creation leads with preserved amount and description without false missing-before warning',()=>{
  const s=audit.operationSummary(added);
  assert.match(s.title,/إضافة مصروف جديد/);
  assert.match(s.title,/٨٤/);
  const body=audit.operationBody(added,true);
  assert.match(body,/إيداع في البنك للرواتب/);
  assert.match(body,/EXP-DEMO/);
  assert.doesNotMatch(body,/قبل غير|غير محفوظ|فرق الدين/);
  assert.match(body,/لا يثبت تنفيذ/);
  assert.match(body,/يمكن طلب توضيح/);
});
test('accountant gets facts without owner review hints',()=>{
  const card=ledger.renderCard(added,audit);
  assert.match(card,/٨٤/);
  assert.match(card,/مصاريف إيداعات الرواتب/);
  assert.doesNotMatch(card,/للمراجعة|يمكن طلب توضيح|قرار المراجعة/);
});
test('edits show changed values and deletions retain saved deleted amount',()=>{
  const edit={action:'edit',recordType:'expense',changes:[{field:'amount',oldValue:100,newValue:84}]};
  assert.match(audit.operationBody(edit),/من 100 إلى 84/);
  const deleted={action:'delete',recordType:'expense',fullSnapshot:{amount:84,description:'مصروف محذوف'},reason:'تصحيح'};
  assert.match(audit.operationSummary(deleted).title,/حذف مصروف.*٨٤/);
  assert.match(audit.operationBody(deleted),/تصحيح/);
});
test('restore, missing values and escaping never invent financial data',()=>{
  assert.match(audit.operationSummary({action:'restore',recordType:'expense',fullSnapshotAfter:{amount:0}}).title,/استرجاع/);
  assert.doesNotMatch(audit.operationSummary({action:'create',recordType:'expense'}).title,/د.ك/);
  assert.doesNotMatch(audit.operationBody({...added,description:'<script>',fullSnapshotAfter:{description:'<script>'}}),/<script>/);
});