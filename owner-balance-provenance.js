/* Read-only provenance presentation. All financial results come from the unified engine. */
(function(root) {
  'use strict';
  const labels={totalDebt:'إجمالي الدين',lateAmount:'الإيجار المتراكم',violations:'المخالفات',residencyFees:'رسوم الإقامة',oldDebts:'الدين القديم',netAdvance:'السلف الصافية',driverBalance:'رصيد السائق'};
  const components=['lateAmount','violations','residencyFees','oldDebts','netAdvance','driverBalance'];
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const amount=v=>Number.isFinite(Number(v))?Number(v).toLocaleString('ar-KW',{minimumFractionDigits:3,maximumFractionDigits:3})+' د.ك':'غير مسجل';
  const types={
    violations:['سداد مخالفة','تحصيل مخالفة'],
    residencyFees:['سداد رسوم إقامة','تحصيل رسوم إقامة'],
    netAdvance:['سلفة إلى السائق','تحصيل سلفة من السائق'],
    lateAmount:['أجرة يومية','أجرة شهرية','إجازة سنوية'],
    oldDebts:['دين قديم','أجرة يومية','أجرة شهرية']
  };
  function sourceRecords(key,driverId,payments) {
    // Context links, not a second ledger. One parent row even with many allocations.
    const seen=new Set();
    return (payments||[]).filter(p=>{
      if(p.driverId!==driverId||String(p.status||'').toLowerCase()==='voided')return false;
      const kinds=(Array.isArray(p.allocations)?p.allocations:[p]).map(a=>a.allocationKind);
      const matches=key==='totalDebt'||key==='driverBalance'||
        (types[key]||[]).includes(p.type)||
        (key==='oldDebts'&&kinds.includes('oldDebt'))||
        (key==='lateAmount'&&kinds.some(k=>k==='currentRent'||k==='legacyRent'));
      if(!matches)return false;
      if(p.id&&seen.has(p.id))return false;
      if(p.id)seen.add(p.id);
      return true;
    });
  }
  function model(driver,payments,calculate) {
    if(!driver?.id||typeof calculate!=='function')throw new Error('محرك الرصيد أو مرجع السائق غير متاح');
    const active=(payments||[]).filter(p=>String(p.status||'').toLowerCase()!=='voided');
    const result=calculate(driver.id,driver,active);
    if(!result||!components.concat('totalDebt').every(k=>Number.isFinite(result[k])))throw new Error('لم يُرجع محرك الرصيد أرقاماً صالحة؛ لا يمكن عرض مصادر موثوقة');
    return {driver,result,active};
  }
  const raw=(title,value)=>`<details><summary>${esc(title)}</summary><pre>${esc(JSON.stringify(value,null,2))}</pre></details>`;
  function contractPeriod(o) {
    const format=v=>{
      if(!v)return null;
      const d=v.toDate?v.toDate():v.seconds!=null?new Date(v.seconds*1000):new Date(v);
      return Number.isNaN(+d)?null:d.toLocaleDateString('ar-KW');
    };
    const start=format(o.contractStart),end=format(o.contractEnd);
    return start||end?`فترة العقد: ${start||'بداية غير مسجلة'} — ${end||'نهاية غير مسجلة'}`:'فترة العقد غير مسجلة';
  }
  function allocationHtml(p,obligations=[]) {
    const rows=Array.isArray(p.allocations)&&p.allocations.length?p.allocations:p.allocationKind?[p]:[];
    if(!rows.length)return '<p>لا توجد تخصيصات تفصيلية محفوظة لهذه الدفعة.</p>';
    const kinds={oldDebt:'سداد دين قديم',currentRent:'إيجار العقد',legacyOldDebt:'سداد دين قديم غير مفصل',legacyRent:'إيجار غير مفصل',noncash:'تسوية غير نقدية',unallocated:'مبلغ غير مخصص'};
    return '<h5>التخصيصات المحفوظة · أجزاء من الدفعة وليست دفعات إضافية</h5><ul>'+rows.map(a=>{
      const kind=a.allocationKind||a.kind;
      const index=a.obligationId?obligations.findIndex(o=>o.id===a.obligationId||o.obligationId===a.obligationId):-1;
      const target=index>=0?`بند الدين القديم ${index+1}`:a.obligationId?'التزام مرتبط (تفاصيله غير متاحة)':a.contractId?'العقد المرتبط':kind==='unallocated'?'دون تخصيص':'الوجهة غير مسجلة';
      const value=a===p?(a.allocationAmount??a.amount):(a.amount??a.allocationAmount);
      return `<li><strong>${esc(kinds[kind]||'تخصيص غير مصنف')}</strong> · ${amount(value)}<p>الوجهة: ${esc(target)}</p>${raw('مراجع التخصيص وتفاصيله المحفوظة',a)}</li>`;
    }).join('')+'</ul>';
  }
  const core={labels,components,sourceRecords,model,contractPeriod,allocationHtml};
  if(typeof module!=='undefined'&&module.exports)module.exports=core;
  root.OwnerBalanceProvenance=core;
  if(typeof document==='undefined')return;
  let currentId=null,trigger=null,dialog=null;
  const sourceButton=(tab,id,label)=>`<button type="button" class="btn outline" data-provenance-tab="${tab}" data-record-id="${esc(id||'')}">${esc(label)}</button>`;
  function close() {
    if(!dialog?.open)return;
    dialog.close();
    trigger?.focus();
  }
  function ensureDialog() {
    if(dialog)return;
    dialog=document.createElement('dialog');dialog.className='owner-provenance';dialog.dir='rtl';
    dialog.setAttribute('aria-labelledby','owner-provenance-title');
    document.body.append(dialog);
    dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
    dialog.addEventListener('keydown',e=>{
      e.stopPropagation();
      if(e.key==='Escape'){e.preventDefault();close();}
    });
    dialog.addEventListener('click',e=>{
      if(e.target===dialog||e.target.closest('[data-provenance-close]'))return close();
      const drill=e.target.closest('[data-provenance-drill]');
      if(drill)return show(drill.dataset.provenanceDrill);
      const link=e.target.closest('[data-provenance-tab]');
      if(link){close();root.OwnerDriverTabs?.openSource(link.dataset.provenanceTab,link.dataset.recordId);}
    });
    // Native modal dialog supplies inert background and focus containment.
  }
  function show(key,origin) {
    if(!Object.hasOwn(labels,key))return;
    if(origin)trigger=origin;
    ensureDialog();
    let html='';
    try {
      const {driver,result:x,active}=model(gDriverMap[currentId],gPayments,calculateDriverDebtDetailed);
      html=`<h2 id="owner-provenance-title">${esc(labels[key])} · ${esc(driver.name||driver.id)}</h2>
        <p class="op-amount">${amount(x[key])}</p><p class="op-notice">حساب حالي من محرك الرصيد الموحد عند فتح هذه اللوحة، وليس قيمة تاريخية مسجلة قبل تعديل. السجلات أدناه سياق للمراجعة؛ لا تُجمع الدفعة وتخصيصاتها مرتين.</p>`;
      if(key==='totalDebt'||key==='driverBalance') {
        html+=`<h3>تفصيل الحساب الحالي</h3><div class="op-breakdown">${components.map(k=>`<button type="button" data-provenance-drill="${k}"><span>${esc(labels[k])}${k==='driverBalance'?' (يُخصم)':''}</span><strong>${amount(x[k])}</strong></button>`).join('')}</div>
          <p>الإجمالي = الحد الأعلى بين صفر و(الإيجار + المخالفات + الإقامة + الدين القديم + السلف − رصيد السائق). قد يكون الرصيد ناتجاً عن فائض الإيجار أو فائض تسوية الدين القديم؛ لا يوفر المحرك تفصيلاً منفصلاً لمصدر كل جزء منه.</p>`;
      }
      if(key==='oldDebts') {
        html+=`<p>المسدد للدين القديم وفق المحرك: ${amount(x.oldDebtPaid)}</p>`;
        html+=(x.oldDebtDetails||[]).length?x.oldDebtDetails.map((o,i)=>`<section class="op-record"><h3>بند الدين القديم ${i+1}</h3>
          ${o.sourceNeedsReview?'<p class="op-notice">مصدر هذا الدين غير مثبت. راجع المستند الأصلي قبل أي تعديل.</p>':''}
          <p>${esc(contractPeriod(o))} · أصل الدين المحسوب: ${amount(o.originalAmount)}${o.recordedPrincipal!=null?` · الأصل المسجل قبل إعادة الحساب: ${amount(o.recordedPrincipal)}`:''} · الإجازة: ${amount(o.leaveCredit||0)} · أجرة مسددة بعد الانتهاء: ${amount(o.postEndPaid||0)}</p>
          <p>الافتتاح بعد التعديلات (مشتق): ${amount(o.derivedOpeningAmount)} · السداد المخصص اللاحق (مشتق): ${amount(o.derivedPaidAmount)} · المتبقي بعد جميع التسويات (مشتق): ${amount(o.remainingAmount)}</p>
          <p>قد يشمل المتبقي تسويات من مجمع دفعات قديمة أو إيجار بعد الإغلاق لا يحدد المحرك نصيبها كسجل مستقل لكل التزام.</p>
          ${sourceButton('contracts','', 'العقود والتسويات المحفوظة')}${raw('حقول الالتزام كما أعادها المحرك (المشتق ليس لقطة تاريخية)',o)}</section>`).join(''):
          `<p class="op-notice">رصيد قديم إجمالي غير مفصل: ${amount(driver.oldDebts)}. لا يوجد مصدر تاريخي تفصيلي محفوظ لبنود هذا الدين؛ لا يمكن إثبات عقد المنشأ أو وقت إنشاء الدين من هذا الرقم وحده.</p>`;
      }
      if(['lateAmount','driverBalance'].includes(key)) {
        html+=`<p>الإيجار المتوقع: ${amount(x.expectedRentTotal)} · الإيجار المدفوع: ${amount(x.totalRentPaid)} · الإجازة غير النقدية: ${amount(x.annualLeaveTotal)}</p>
          ${raw('الفترات المحسوبة حالياً',x.periods||[])}${raw('الفترات المغلقة التي أعادها المحرك',x.sealedPeriods||[])}`;
      }
      const records=sourceRecords(key,driver.id,active);
      html+=`<h3>السجلات المرتبطة (${records.length})</h3><p>المبلغ هو مبلغ السجل الأصلي، وليس بالضرورة كامل مساهمته في هذه الفئة. تفاصيل التخصيصات محفوظة داخل نفس السجل. ارتباط التحصيل بنفس السائق لا يثبت تسديد مخالفة بعينها دون مرجع محفوظ.</p>`;
      html+=records.map(p=>`<section class="op-record"><h4>${esc(p.type||'دفعة')} · ${amount(p.amount)}</h4>
        <p>${esc(root.AuditHistory?.date(p.date)?.toLocaleDateString('ar-KW')||'تاريخ غير مسجل')}</p>
        ${allocationHtml(p,x.oldDebtDetails||[])}
        ${p.id?sourceButton('payments',p.id,'عرض سجل الدفعة في تبويب الدفعات'):''}${raw('مرجع السجل وحقائقه الحالية المحفوظة',p)}</section>`).join('')||'<p>لا توجد دفعات مرتبطة ضمن البيانات المحملة. هذا لا يثبت عدم وجود مصدر تاريخي.</p>';
      html+=sourceButton('audit','','تدقيق السائق · الحقائق التاريخية المسجلة');
    } catch(e) {
      html=`<h2 id="owner-provenance-title">مصادر الرصيد</h2><p role="alert">${esc(e.message)}</p>`;
    }
    dialog.innerHTML=`<div class="op-content"><button type="button" class="btn outline op-close" data-provenance-close autofocus aria-label="إغلاق مصادر الرصيد">إغلاق ×</button>${html}</div>`;
    if(!dialog.open)dialog.showModal();
    dialog.querySelector('[data-provenance-close]').focus();
  }
  core.mount=function(id) {
    currentId=id;
    const panel=document.getElementById('od-summary');if(!panel)return;
    const bind=(el,key)=>{
      if(!el)return;
      el.dataset.provenanceKey=key;el.tabIndex=0;el.setAttribute('role','button');
      el.setAttribute('aria-haspopup','dialog');el.setAttribute('aria-label','عرض مصادر '+labels[key]);
      el.classList.add('op-clickable');
      el.onclick=()=>show(key,el);
      el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();show(key,el);}};
    };
    const cards=panel.querySelectorAll(':scope > .mini-grid .kpi');
    ['totalDebt','lateAmount','oldDebts'].forEach((k,i)=>bind(cards[i],k));
    ['lateAmount','violations','residencyFees','oldDebts','netAdvance','driverBalance','totalDebt'].forEach((k,i)=>bind(panel.querySelectorAll('.explain-item')[i],k));
  };
})(typeof window!=='undefined'?window:globalThis);