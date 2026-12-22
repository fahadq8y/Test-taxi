// Cash is counted once, from the receipt, not again from its distribution.
function _ubTransfer(x){return ['تحويل من حساب رامي إلى بنك وربه','تحويل من بنك وربه إلى حساب رامي'].includes(x.type);}
function _ubCashKind(p){
    if(!p || p.status==='voided' || p.allocationKind==='noncash' || p.type==='إجازة سنوية') return 'noncash';
    if(['سداد مخالفة','سداد رسوم إقامة','سلفة إلى السائق'].includes(p.type)) return 'recoverableCost';
    if(['تحصيل رسوم رواتب','تحصيل رسوم إيداعات الرواتب'].includes(p.type)) return 'salaryIncome';
    if(['تحصيل مخالفة','تحصيل رسوم إقامة','تحصيل سلفة من السائق'].includes(p.type) || ['violation','residency','advance'].includes(p.allocationKind)) return 'receivableSettlement';
    if(['أجرة يومية','أجرة شهرية','دين قديم'].includes(p.type)) return 'operatingRevenue';
    return p.type==='سداد رواتب'?'salaryExpense':'other';
}
function _ubCashParts(p){
    if(p.status==='voided') return [];
    const parts=_ubPaymentParts(p);
    return parts.length ? parts.map(a=>({...a,type:p.type})) : [{...p,amount:_ubPaymentAmount(p)}];
}
function _ubCash(revenues,expenses,payments){
    const total=rows=>rows.reduce((s,x)=>s+(x.status==='voided'||_ubTransfer(x)?0:_ubPaymentAmount(x)),0);
    const direct=total(revenues), costs=total(expenses);
    const t={operatingRevenue:0,receivableSettlement:0,salaryIncome:0,recoverableCost:0,salaryExpense:0};
    for(const p of payments) for(const a of _ubCashParts(p)){
        const k=_ubCashKind({...p,...a});if(Object.hasOwn(t,k)) t[k]+=a.amount;
    }
    const income=_ubMoney(direct+t.operatingRevenue+t.salaryIncome), received=_ubMoney(income+t.receivableSettlement),spent=_ubMoney(costs+t.recoverableCost+t.salaryExpense);
    return {...t,direct,costs,income,received,spent,net:_ubMoney(received-spent)};
}
// تصنيف موحد للربح والخسارة: النقد يُرحّل من الدفعة الأم مرة واحدة،
// أما الإيراد/المصروف فيُستخرج من أجزاء التخصيص فقط.
function classifyDriverPaymentForPL(payment) {
    if (!payment || payment.status === 'voided') return { operatingRevenue: 0, operatingExpense: 0 };
    const parts = _ubPaymentParts(payment);
    const operatingRevenue = parts
        .filter(p => p.allocationKind === 'currentRent' || p.allocationKind === 'legacyRent')
        .reduce((sum, p) => sum + p.amount, 0);
    // Old debt, violation/residency/advance collections, company-paid driver
    // costs and advances are receivable movements, not new P&L activity.
    // Annual leave is non-cash; transfers are handled by their own collections.
    const operatingExpense = 0;
    const salaryFee = (payment.type === 'تحصيل رسوم رواتب' || payment.type === 'تحصيل رسوم إيداعات الرواتب')
        ? _ubPaymentAmount(payment) : 0;
    return { operatingRevenue: _ubMoney(operatingRevenue + salaryFee), operatingExpense };
}

// دالة موحدة لحساب الأرصدة في جميع الصفحات حسب النظام المحاسبي الجديد
function calculateUnifiedBalances(revenues, expenses, driverPayments, drivers) {
    console.log('🔄 بدء حساب الأرصدة الموحدة...');
    console.log('📊 البيانات:', {
        revenues: revenues?.length || 0,
        expenses: expenses?.length || 0,
        driverPayments: driverPayments?.length || 0,
        drivers: drivers?.length || 0
    });
    
    let bankBalance = 0;
    let warbaBalance = 0;
    let salaryBalance = 0;
    let totalDriverDebts = 0;
    let totalRevenues = 0;
    let totalExpenses = 0;

    // حساب الإيرادات العادية
    if (revenues && revenues.length > 0) {
        revenues.forEach(revenue => {
            if(revenue.status==='voided') return;
            const amount = parseFloat(revenue.amount || 0);
            
            if (revenue.type === 'تحويل من حساب رامي إلى بنك وربه') {
                // تحويل من حساب رامي إلى بنك وربه (لا يحتسب في إجمالي الإيرادات)
                bankBalance -= amount;  // خصم من حساب رامي
                warbaBalance += amount; // إضافة إلى بنك وربه
            } else {
                // إيرادات عادية تضاف إلى حساب رامي وإجمالي الإيرادات
                totalRevenues += amount;
                bankBalance += amount;
            }
        });
    }

    // حساب المصروفات العادية
    if (expenses && expenses.length > 0) {
        expenses.forEach(expense => {
            if(expense.status==='voided') return;
            const amount = parseFloat(expense.amount || 0);
            
            if (expense.type === 'تحويل من بنك وربه إلى حساب رامي') {
                // تحويل من بنك وربه إلى حساب رامي (لا يحتسب في إجمالي المصروفات)
                warbaBalance -= amount; // خصم من بنك وربه
                bankBalance += amount;  // إضافة إلى حساب رامي
            } else if (expense.type === 'سحب فهد') {
                // سحب فهد من بنك وربه فقط (يحتسب في إجمالي المصروفات)
                totalExpenses += amount;
                warbaBalance -= amount;
            } else if (expense.type === 'مصاريف إيداعات الرواتب') {
                // مصاريف إيداعات الرواتب تخصم من الرصيد البنكي ورصيد الرواتب
                totalExpenses += amount;
                bankBalance -= amount;
                salaryBalance -= amount;
            } else {
                // مصروفات عادية تخصم من حساب رامي وتحتسب في إجمالي المصروفات
                totalExpenses += amount;
                bankBalance -= amount;
            }
        });
    }

    // تصنيف دفعات السائقين: النقد يُحتسب لاحقاً من الدفعة الأم مرة واحدة،
    // بينما إجمالي الربح والخسارة يعتمد على أجزاء التخصيص.
    if (driverPayments && driverPayments.length > 0) {
        driverPayments.forEach(payment => {
            if (payment.status === 'voided') return;
            const classification = classifyDriverPaymentForPL(payment);
            totalRevenues += classification.operatingRevenue;
            totalExpenses += classification.operatingExpense;
        });
    }

    // حساب دفعات السائقين حسب النظام المحاسبي الجديد
    if (driverPayments && driverPayments.length > 0) {
        driverPayments.forEach(payment => {
            if (payment.status === 'voided') return;
            const amount = parseFloat(payment.amount) || 0;
            
            switch(payment.type) {
                // دفعات تزيد الرصيد البنكي (تحصيل من السائق)
                case 'أجرة يومية':
                case 'أجرة شهرية':
                case 'تحصيل مخالفة':
                case 'تحصيل رسوم إقامة':
                case 'دين قديم':
                    bankBalance += amount;
                    break;
                
                // إجازة سنوية: تضاف كإيراد وتُخصم كمصروف = صافي صفر على رصيد رامي
                case 'إجازة سنوية':
                    // لا تؤثر على رصيد رامي (إيراد ومصروف بنفس القيمة يلغيان بعضهما)
                    break;
                
                // دفعات تنقص الرصيد البنكي (الشركة تدفع)
                case 'سداد مخالفة':
                case 'سداد رسوم إقامة':
                    bankBalance -= amount;
                    break;
                
                // سلفة إلى السائق: تنقص حساب رامي
                case 'سلفة إلى السائق':
                    bankBalance -= amount;
                    break;
                
                // تحصيل سلفة من السائق: تزيد حساب رامي
                case 'تحصيل سلفة من السائق':
                    bankBalance += amount;
                    break;
                
                // رسوم الرواتب (نظام منفصل)
                case 'تحصيل رسوم رواتب':
                case 'تحصيل رسوم إيداعات الرواتب':
                    // تضاف للرصيد البنكي ورصيد الرواتب
                    bankBalance += amount;
                    salaryBalance += amount;
                    break;
                case 'سداد رواتب':
                    salaryBalance -= amount;
                    break;
            }
        });
    }

    // حساب ديون السائقين حسب النظام الجديد
    if (drivers && drivers.length > 0) {
        drivers.forEach(driver => {
            try {
                const driverDebts = calculateDriverDebt(driver.id, driver, driverPayments);
                totalDriverDebts += driverDebts;
            } catch (error) {
                console.error('خطأ في حساب دين السائق:', driver.name || driver.id, error);
                // نتجاهل هذا السائق ونكمل مع الباقي
            }
        });
    }

    const cash = _ubCash(revenues||[],expenses||[],driverPayments||[]);
    totalRevenues=cash.received;totalExpenses=cash.spent;
    console.log('✅ انتهى حساب الأرصدة:', {
        bankBalance: bankBalance.toFixed(3),
        warbaBalance: warbaBalance.toFixed(3),
        salaryBalance: salaryBalance.toFixed(3),
        totalDriverDebts: totalDriverDebts.toFixed(3),
        totalRevenues: totalRevenues.toFixed(3),
        totalExpenses: totalExpenses.toFixed(3)
    });
    
    return {
        bankBalance: bankBalance,
        warbaBalance: warbaBalance,
        salaryBalance: salaryBalance,
        cash, totalDriverDebts: totalDriverDebts,
        totalRevenues: totalRevenues,
        totalExpenses: totalExpenses
    };
}

// 🔧 FIX #027 helpers — مرفوعة لنطاق الوحدة عشان تقرير "أداء السائق الفردي" يستخدم نفس حساب الأشهر بالضبط
function _completedMonthsAnchored(startDate, asOfDate){ if(!startDate||!asOfDate) return 0; let count=(asOfDate.getFullYear()-startDate.getFullYear())*12+(asOfDate.getMonth()-startDate.getMonth()); const anchorDay=startDate.getDate(); const lastDayAsOf=new Date(asOfDate.getFullYear(),asOfDate.getMonth()+1,0).getDate(); const anniv=Math.min(anchorDay,lastDayAsOf); if(asOfDate.getDate()<anniv) count-=1; return Math.max(0,count); }
function _addMonthsClamped(date,n){ const total=date.getMonth()+n; const ty=date.getFullYear()+Math.floor(total/12); const tm=((total%12)+12)%12; const lastDay=new Date(ty,tm+1,0).getDate(); return new Date(ty,tm,Math.min(date.getDate(),lastDay)); }
// 🆕 FIX #029: مساعدات تفصيل فترات العقود (إضافة فقط لأجل العرض — لا تغيّر أي حساب قائم)
function _ubPayDate(p){ const d=p&&p.date?(p.date.toDate?p.date.toDate():new Date(p.date)):null; return (d&&!isNaN(d.getTime()))?d:null; }
 function _ubMoney(value){ const n=parseFloat(value); return Number.isFinite(n) ? Math.round(n*1000)/1000 : 0; }
 function _ubPaymentAmount(p){ return _ubMoney(p && p.amount); }
 // A missing currentContractId is not permission to accept arbitrary rent IDs.
 // The historical writer used driverId + the UTC date of the *current* start.
 // Never resurrect an identity belonging to a sealed/renewed contract.
 function _ubCurrentContractId(driverId, driver, asOf) {
     if (!driver || !driverId) return null;
     const startRaw = driver.contractStartDate;
     const start = startRaw && (startRaw.toDate ? startRaw.toDate() : new Date(startRaw));
     const history = Array.isArray(driver.contractHistory) ? driver.contractHistory : [];
     const sealed = c => c && (c.sealed === true || c.type === 'إنهاء عقد' || c.carryOver !== undefined || c.transferredToOldDebts !== undefined);
     const date = value => { const d = value && (value.toDate ? value.toDate() : new Date(value)); return d && !isNaN(d.getTime()) ? d : null; };
     const end = date(driver.contractEndDate);
     if (asOf && end && date(asOf) >= end) return null;
     const explicit = driver.currentContractId || null;
     if (explicit) return history.some(c => sealed(c) && c.contractId === explicit) ? null : explicit;
     if (!start || isNaN(start.getTime())) return null;
     const id = `${driverId}-${start.toISOString().slice(0,10)}`;
     if (history.some(c => sealed(c) && (c.contractId === id || (date(c.startDate) && date(c.startDate).getTime() === start.getTime())))) return null;
     const matching = history.filter(c => !sealed(c) && c.note !== 'تعديل عقد' && c.type !== 'تعديل' &&
         c.hidden !== true && date(c.startDate) && date(c.startDate).getTime() === start.getTime() && c.contractId);
     if (matching.some(c => c.contractId !== id)) return matching.every(c => c.contractId === matching[0].contractId) ? matching[0].contractId : null;
     // Do not reuse an older ID after a renewal changed the current start.
     if (history.some(c => c.contractId === id && date(c.startDate) && date(c.startDate).getTime() !== start.getTime())) return null;
     return id;
 }
 function _ubPaymentParts(p){
     if (!p) return [];
     if (Array.isArray(p.allocations) && p.allocations.length) {
         const parts = p.allocations.map(a => ({
         allocationKind: a.allocationKind || a.kind,
         amount: _ubMoney(a.allocationAmount !== undefined ? a.allocationAmount : a.amount),
         obligationId: a.obligationId || null, contractId: a.contractId || null
         })).filter(a => a.amount > 0 && a.allocationKind);
         const total = parts.reduce((s,a) => s + a.amount, 0);
         const parent = _ubPaymentAmount(p);
         if (total > parent + 0.001) return [{ allocationKind:'unallocated', amount:parent }];
         if (parent - total > 0.001) parts.push({ allocationKind:'unallocated', amount:_ubMoney(parent - total) });
         return parts;
     }
     if (p.allocationKind) {
         const parent = _ubPaymentAmount(p);
         const amount = _ubMoney(p.allocationAmount !== undefined ? p.allocationAmount : p.amount);
         if (amount > parent + 0.001) return [{ allocationKind:'unallocated', amount:parent }];
         const part = { allocationKind:p.allocationKind, amount:Math.min(amount, parent), obligationId:p.obligationId || null, contractId:p.contractId || null };
         return parent - part.amount > 0.001 ? [part, { allocationKind:'unallocated', amount:_ubMoney(parent - part.amount) }] : [part];
     }
     if (p.type === 'دين قديم') return [{ allocationKind:'legacyOldDebt', amount:_ubPaymentAmount(p) }];
     if (p.type === 'أجرة يومية' || p.type === 'أجرة شهرية') return [{ allocationKind:'legacyRent', amount:_ubPaymentAmount(p) }];
     if (p.type === 'إجازة سنوية') return [{ allocationKind:'noncash', amount:_ubPaymentAmount(p) }];
     return [];
 }
 function _ubAllocatedAmount(p, kinds){ return _ubPaymentParts(p).filter(a => kinds.indexOf(a.allocationKind) >= 0).reduce((s,a) => s + a.amount, 0); }
 function _ubIsRentPayment(p){ return _ubAllocatedAmount(p, ['currentRent','legacyRent']) > 0; }
 function _ubPeriodPaid(payments, start, end, contractId){ if(!start||!end) return 0; return (payments||[]).filter(p=>_ubIsRentPayment(p)).reduce((s,p)=>{ const d=_ubPayDate(p); if(!(d&&d>=start&&d<=end)) return s; return s + _ubPaymentParts(p).filter(a => a.allocationKind === 'legacyRent' || (a.allocationKind === 'currentRent' && contractId && a.contractId === contractId)).reduce((x,a)=>x+a.amount,0); },0); }
 function _ubObligationOpening(o){ return _ubMoney((o && (o.originalAmount !== undefined ? o.originalAmount : o.amount)) || 0) + _ubMoney(o && (o.adjustmentAmount !== undefined ? o.adjustmentAmount : o.signedAdjustment) || 0); }
 function deriveOldDebtObligations(details, payments){
     const activePayments = (payments || []).filter(p => p.status !== 'voided');
     return (details || []).map(o => {
         const opening = _ubObligationOpening(o);
         const paid = activePayments.reduce((sum,p) => sum + _ubPaymentParts(p).filter(a => a.allocationKind === 'oldDebt' && a.obligationId === o.id).reduce((s,a) => s + a.amount, 0), 0);
         return { ...o, originalAmount: _ubMoney(o.originalAmount !== undefined ? o.originalAmount : o.amount), remainingAmount: Math.max(0, _ubMoney(opening - paid)), derivedOpeningAmount: opening, derivedPaidAmount: _ubMoney(paid) };
     });
 }
 function buildPaymentAllocationPlan(amount, obligations, contractId, reason){
     let remaining = _ubMoney(amount); const result = [];
     (obligations || []).filter(o => _ubMoney(o.derivedOpeningAmount !== undefined ? o.derivedOpeningAmount - (o.derivedPaidAmount || 0) : _ubObligationOpening(o)) > 0).forEach(o => {
         if (remaining <= 0) return;
         const available = _ubMoney(o.derivedOpeningAmount !== undefined ? o.derivedOpeningAmount - (o.derivedPaidAmount || 0) : _ubObligationOpening(o));
         const part = Math.min(remaining, available);
         result.push({ allocationKind:'oldDebt', kind:'oldDebt', allocationAmount:_ubMoney(part), amount:_ubMoney(part), obligationId:o.id, ...(o.contractId?{contractId:o.contractId}:{}), reason:reason || 'اقتراح النظام — الأقدم أولاً' });
         remaining = _ubMoney(remaining - part);
     });
     if (remaining > 0 && contractId) result.push({ allocationKind:'currentRent', kind:'currentRent', allocationAmount:remaining, amount:remaining, contractId, reason:reason || 'اقتراح النظام — المتبقي للعقد الحالي' });
     if (remaining > 0 && !contractId) result.push({ allocationKind:'credit', kind:'credit', allocationAmount:remaining, amount:remaining, reason:reason || 'رصيد زائد بعد التسوية' });
     return result;
 }

// دالة موحدة لحساب ديون السائق حسب النظام المحاسبي الجديد
// #004: إصلاح دعم العقود الشهرية
// #005: إضافة دعم contractHistory لحساب كل فترة بعقدها
// #006: Fallback للسائقين القدامى بدون contractHistory
// 🆕 #029: ترجع أيضاً periods[] و sealedPeriods[] لعرض تفصيلي (إضافة فقط — لا تؤثر على totalDebt ولا أي حقل قائم)
function calculateDriverDebtDetailed(driverId, driver, driverPayments, asOf = new Date()) {
    let totalDebt = 0;
    const _periods = [];        // 🆕 #029
    const _sealedPeriods = [];  // 🆕 #029
    // ===== حقول العرض الموحّدة (تُستهلك في كل الصفحات) =====
    const _pd = (d) => d ? (d.toDate ? d.toDate() : new Date(d)) : null;
    const _contractStartOut = _pd(driver.contractStartDate) || _pd(driver.createdAt) || new Date();
    const _contractEndOut = _pd(driver.contractEndDate);
    const _todayOut = asOf;
    const _contractEnded = !!(_contractEndOut && !isNaN(_contractEndOut.getTime()) && _todayOut >= _contractEndOut);
    const _daysAfterEnd = _contractEnded ? Math.floor((_todayOut - _contractEndOut)/86400000) : 0;
    const _contractTypeOut = driver.contractType || 'daily';
    const _dailyWageOut = _contractTypeOut === 'monthly' ? parseFloat(driver.monthlyPayment||0) : parseFloat(driver.dailyWage||driver.dailyRent||driver.dailyFee||0);
    let _lastPaymentOut = null; // 🆕 يُحسب أدناه من الدفعات الفعلية (فلوس دخلت من السائق فقط)
    
    // الحصول على مدفوعات السائق
    const payments = driverPayments ? driverPayments.filter(payment => payment.driverId === driverId && (!_ubPayDate(payment) || _ubPayDate(payment)<=asOf) && payment.status !== 'voided') : [];

    // 🆕 آخر سداد = آخر دفعة فلوس دخلت من السائق فقط (تقلّل دينه أو تزيد رصيده).
    // تُستثنى خصومات الشركة عنه (سداد مخالفة، سداد رسوم إقامة، سلفة إلى السائق). null = لا يوجد سداد.
    const _MONEY_IN_TYPES = ['أجرة يومية','أجرة شهرية','إجازة سنوية','دين قديم','تحصيل مخالفة','تحصيل رسوم إقامة','تحصيل رسوم إيداعات الرواتب','تحصيل رسوم رواتب','تحصيل سلفة من السائق'];
    payments.forEach(p => {
        if (_MONEY_IN_TYPES.indexOf(p.type) === -1) return;
        const _dpDate = _pd(p.date);
        if (_dpDate && !isNaN(_dpDate.getTime()) && (!_lastPaymentOut || _dpDate > _lastPaymentOut)) _lastPaymentOut = _dpDate;
    });
    
    const today = asOf;
    let expectedRentTotal = 0;
    
    // #022: استخراج العقود الحقيقية فقط (تجاهل "تعديل عقد" و"تعديل" والمخفية يدوياً)
    // #024: الفترات المقفولة (رُحّل رصيدها للديون القديمة) لا يُعاد حساب إيجارها ولا تُحتسب دفعاتها
      const _toDateSafe = (d) => { if (!d) return null; const x = d.toDate ? d.toDate() : new Date(d); return isNaN(x.getTime()) ? null : x; };
      const _isSealed = (c) => !!(c && (c.sealed === true || c.type === 'إنهاء عقد' || c.carryOver !== undefined || c.transferredToOldDebts !== undefined));
      let sealedUntil = null;
      (driver.contractHistory || []).forEach(c => {
          if (_isSealed(c)) {
              const e = _toDateSafe(c.endDate) || _toDateSafe(c.actualEndDate);
              if (e && (!sealedUntil || e > sealedUntil)) sealedUntil = e;
          }
      });
      const realContracts = (driver.contractHistory || []).filter(c =>
        c.note !== 'تعديل عقد' && c.type !== 'تعديل' && c.hidden !== true && !_isSealed(c)
    );

      // 🆕 #031: سائق بلا عقد نهائياً (أُضيف بدون تاريخ بداية ولا سجل عقود) → لا استحقاق إيجار إطلاقاً
      const _noContract = (driver.contractHistory || []).length === 0 && !driver.contractStartDate;

      // 🆕 #029: جمع الفترات المقفولة (المنتهية المرحّلة للديون القديمة) للعرض التفصيلي فقط
      (driver.contractHistory || []).forEach(c => {
          if (!_isSealed(c)) return;
          if (c.note === 'تعديل عقد' || c.type === 'تعديل' || c.hidden === true) return;
          const s = _toDateSafe(c.startDate);
          const e = _toDateSafe(c.endDate) || _toDateSafe(c.actualEndDate);
          const ctype = c.contractType || 'daily';
          const rate = ctype === 'monthly' ? parseFloat(c.monthlyPayment||0) : parseFloat(c.dailyRent||0);
          const exp = (c.expectedRent !== undefined && c.expectedRent !== null) ? parseFloat(c.expectedRent||0) : null;
          const paid = (c.paidRent !== undefined && c.paidRent !== null) ? parseFloat(c.paidRent||0) : ((s&&e) ? _ubPeriodPaid(payments, s, e, c.contractId) : null);
          const carry = (c.carryOver !== undefined && c.carryOver !== null) ? parseFloat(c.carryOver||0) : null;
          _sealedPeriods.push({ contractType: ctype, rate: rate, start: s, end: e, expected: exp, paid: paid, carryOver: carry, sealed: true });
      });

      // #025: عقد منتهي نهائياً ومقفول (ما فيه عقد نشط لاحق) — أي دفعة أجرة بعد تاريخ الإنهاء
      // تُحتسب سداداً للدين القديم لا رصيداً وهمياً، وأي زيادة تتحوّل رصيداً فعلياً للسائق.
      const _fullyEndedSealed = !!(sealedUntil && realContracts.length === 0 && _contractEnded);

    // #005 + #022: إذا كان لدى السائق عقود حقيقية في contractHistory، نحسب كل فترة بعقدها
    if (realContracts.length > 0) {
        realContracts.forEach((contract, index) => {
            let periodStart = contract.startDate ?
                (contract.startDate.toDate ? contract.startDate.toDate() : new Date(contract.startDate)) : null;

            if (!periodStart) return;

            // نهاية الفترة: إذا كان هناك عقد تالٍ، نستخدم تاريخ بداية العقد التالي
            // إذا كان العقد الأخير (النشط)، نستخدم اليوم
            let periodEnd;
            if (index < realContracts.length - 1) {
                // ليس العقد الأخير - نهايته هي بداية العقد التالي
                const nextContract = realContracts[index + 1];
                periodEnd = nextContract.startDate ?
                    (nextContract.startDate.toDate ? nextContract.startDate.toDate() : new Date(nextContract.startDate)) : today;
            } else {
                // العقد الأخير - 🔧 FIX #010: نهايته إما تاريخ النهاية أو اليوم
                const _pEnd = contract.endDate ? (contract.endDate.toDate ? contract.endDate.toDate() : new Date(contract.endDate)) : (driver.contractEndDate ? (driver.contractEndDate.toDate ? driver.contractEndDate.toDate() : new Date(driver.contractEndDate)) : null);
                periodEnd = (_pEnd && !isNaN(_pEnd.getTime()) && today > _pEnd) ? _pEnd : today;
            }

            // لا نحسب ما بعد اليوم
            if (sealedUntil && periodStart < sealedUntil) periodStart = sealedUntil; // #024
            if (periodStart > today) return;
            if (periodEnd > today) periodEnd = today;

            let _pExp = 0, _pRate = 0; // 🆕 #029
            if (contract.contractType === 'daily') {
                // عقد يومي: عدد الأيام × الأجرة اليومية
                const days = Math.max(0, Math.floor((periodEnd - periodStart) / (1000 * 60 * 60 * 24)));
                const rate = parseFloat(contract.dailyRent || 0);
                _pRate = rate; _pExp = days * rate; // 🆕 #029
                expectedRentTotal += days * rate;
            } else if (contract.contractType === 'monthly') {
                // عقد شهري: عدد الأشهر الكاملة × المبلغ الشهري
                const rate = parseFloat(contract.monthlyPayment || 0);
                const startYear = periodStart.getFullYear();
                const startMonth = periodStart.getMonth();
                const endYear = periodEnd.getFullYear();
                const endMonth = periodEnd.getMonth();
                const monthsDiff = _completedMonthsAnchored(periodStart, periodEnd); // FIX #027
                _pRate = rate; _pExp = monthsDiff * rate; // 🆕 #029
                expectedRentTotal += monthsDiff * rate;
            }
            // 🆕 #029: حفظ الفترة للعرض التفصيلي (لا يؤثر على الحساب)
            const _periodId = contract.contractId || (_toDateSafe(contract.startDate)?.getTime() === _toDateSafe(driver.contractStartDate)?.getTime() ? _ubCurrentContractId(driverId, driver) : null);
            _periods.push({ contractId: _periodId, contractType: contract.contractType||'daily', rate: _pRate, start: periodStart, end: periodEnd, expected: _pExp, paid: _ubPeriodPaid(payments, periodStart, periodEnd, _periodId), isImplicit: false, sealed: false });
        });

        // 🔧 #022b: اكتشاف "العقد الضمني" للسائقين القدامى
        // saveNewContract القديم كان يحفظ العقد السابق فقط في history (بدون الجديد)
        // النتيجة: آخر realContract = العقد القديم، لكن driver.contractType الحالي = العقد الجديد
        // الحل: لو driver الحالي يختلف عن آخر سجل → فيه عقد جديد ضمني نحسبه بأجرة driver الحالية
        const _lastRC = realContracts[realContracts.length - 1];
        const _lastType = _lastRC.contractType;
        const _lastRate = _lastType === 'daily' ? parseFloat(_lastRC.dailyRent||0) : parseFloat(_lastRC.monthlyPayment||0);
        const _drvType = driver.contractType || 'daily';
        const _drvRate = _drvType === 'daily' ? parseFloat(driver.dailyRent||driver.dailyWage||0) : parseFloat(driver.monthlyPayment||0);
        if (_drvType !== _lastType || _drvRate !== _lastRate) {
            // العقد الضمني يبدأ من نهاية آخر سجل (أو من contractStartDate الحالي إن كان أحدث)
            let _implStart = _lastRC.endDate ? (_lastRC.endDate.toDate ? _lastRC.endDate.toDate() : new Date(_lastRC.endDate)) : null;
            if (driver.contractStartDate) {
                const _drvStart = driver.contractStartDate.toDate ? driver.contractStartDate.toDate() : new Date(driver.contractStartDate);
                if (!_implStart || _drvStart > _implStart) _implStart = _drvStart;
            }
            if (sealedUntil && _implStart && _implStart < sealedUntil) _implStart = sealedUntil; // #024
            if (_implStart && _implStart < today) {
                const _e = driver.contractEndDate ? (driver.contractEndDate.toDate ? driver.contractEndDate.toDate() : new Date(driver.contractEndDate)) : null;
                let _implEnd = (_e && !isNaN(_e.getTime()) && today > _e) ? _e : today;
                if (_implEnd > today) _implEnd = today;
                let _iExp = 0; // 🆕 #029
                if (_drvType === 'daily') {
                    const _d = Math.max(0, Math.floor((_implEnd - _implStart) / 86400000));
                    _iExp = _d * _drvRate; // 🆕 #029
                    expectedRentTotal += _d * _drvRate;
                } else {
                    const _m = _completedMonthsAnchored(_implStart, _implEnd); // FIX #027
                    _iExp = _m * _drvRate; // 🆕 #029
                    expectedRentTotal += _m * _drvRate;
                }
                // 🆕 #029: العقد الضمني كفترة عرض
                const _periodId = _ubCurrentContractId(driverId, driver);
                _periods.push({ contractId: _periodId, contractType: _drvType, rate: _drvRate, start: _implStart, end: _implEnd, expected: _iExp, paid: _ubPeriodPaid(payments, _implStart, _implEnd, _periodId), isImplicit: true, sealed: false });
            }
        }
    } else if (!_noContract) {
        // #006: Fallback للسائقين القدامى بدون contractHistory (يتجاوزه سائق "بلا عقد" — #031)
        let contractStart = driver.contractStartDate ?
            (driver.contractStartDate.toDate ? driver.contractStartDate.toDate() : new Date(driver.contractStartDate)) :
            (driver.createdAt ? (driver.createdAt.toDate ? driver.createdAt.toDate() : new Date(driver.createdAt)) : today);
        if (sealedUntil && contractStart < sealedUntil) contractStart = sealedUntil; // #024
        
        const contractType = driver.contractType || 'daily';
        
        if (contractType === 'monthly') {
            // #004 + 🔧 FIX #010: capping
            const _cEnd = driver.contractEndDate ? (driver.contractEndDate.toDate ? driver.contractEndDate.toDate() : new Date(driver.contractEndDate)) : null;
            const _eff = (_cEnd && !isNaN(_cEnd.getTime()) && today > _cEnd) ? _cEnd : today;
            const rate = parseFloat(driver.monthlyPayment || 0);
            const startYear = contractStart.getFullYear();
            const startMonth = contractStart.getMonth();
            const endYear = _eff.getFullYear();
            const endMonth = _eff.getMonth();
            const monthsDiff = _completedMonthsAnchored(contractStart, _eff); // FIX #027
            expectedRentTotal = monthsDiff * rate;
            const _periodId = _ubCurrentContractId(driverId, driver);
            _periods.push({ contractId: _periodId, contractType: 'monthly', rate: rate, start: contractStart, end: _eff, expected: expectedRentTotal, paid: _ubPeriodPaid(payments, contractStart, _eff, _periodId), isImplicit: false, sealed: false }); // 🆕 #029
        } else {
            // عقد يومي - 🔧 FIX #010: capping at contractEndDate
            const _cEnd = driver.contractEndDate ? (driver.contractEndDate.toDate ? driver.contractEndDate.toDate() : new Date(driver.contractEndDate)) : null;
            const _eff = (_cEnd && !isNaN(_cEnd.getTime()) && today > _cEnd) ? _cEnd : today;
            const daysSinceStart = Math.floor((_eff - contractStart) / (1000 * 60 * 60 * 24));
            const dailyWage = parseFloat(driver.dailyWage || driver.dailyRent || 0);
            expectedRentTotal = daysSinceStart * dailyWage;
            const _periodId = _ubCurrentContractId(driverId, driver);
            _periods.push({ contractId: _periodId, contractType: 'daily', rate: dailyWage, start: contractStart, end: _eff, expected: expectedRentTotal, paid: _ubPeriodPaid(payments, contractStart, _eff, _periodId), isImplicit: false, sealed: false }); // 🆕 #029
        }
    }
    
    // حساب إجمالي الأجرة المدفوعة (يومية أو شهرية)
    // #024: استبعاد دفعات الإيجار داخل الفترة المقفولة (حُسبت ضمن الترحيل للديون القديمة)
      const _payDate = (p) => { const d = p.date ? (p.date.toDate ? p.date.toDate() : new Date(p.date)) : null; return (d && !isNaN(d.getTime())) ? d : null; };
      const rentPayments = payments.filter(p =>
          _ubIsRentPayment(p) && p.type !== 'إجازة سنوية' &&
          !(sealedUntil && _payDate(p) && _payDate(p) <= sealedUntil) &&
          !(_fullyEndedSealed && _payDate(p) && _payDate(p) > sealedUntil)
      );
     const currentRentId = _ubCurrentContractId(driverId, driver);
     const historicalContracts = (driver.contractHistory || []).filter(c => c && c.contractId &&
         c.sealed !== true && c.type !== 'إنهاء عقد' && c.carryOver === undefined &&
         c.transferredToOldDebts === undefined && c.note !== 'تعديل عقد' && c.type !== 'تعديل' && c.hidden !== true);
     const totalRentPaid = rentPayments.reduce((sum, p) => sum + _ubPaymentParts(p).filter(a => {
         if (a.allocationKind === 'legacyRent') return true;
         if (a.allocationKind !== 'currentRent' || !a.contractId) return false;
         const paidAt = _payDate(p);
         if (a.contractId === currentRentId) {
             const start = _toDateSafe(driver.contractStartDate);
             return !start || !paidAt || paidAt >= start;
         }
         // Older unsealed contracts remain valid only for payments made before
         // the next contract began; an old reference cannot fund a new term.
         return historicalContracts.some(c => {
             if (c.contractId !== a.contractId) return false;
             const start = _toDateSafe(c.startDate);
             if (!start || !paidAt || paidAt < start) return false;
             const next = historicalContracts.map(h => _toDateSafe(h.startDate))
                 .filter(d => d && d > start).sort((x,y) => x-y)[0];
             const currentStart = _toDateSafe(driver.contractStartDate);
             return !((next && paidAt >= next) || (currentStart && currentStart > start && paidAt >= currentStart));
         });
     }).reduce((s,a) => s + a.amount, 0), 0);
    // #025: دفعات الأجرة المسجّلة بعد إنهاء العقد المقفول تُحوّل لسداد الدين القديم (بالتاريخ، بدون تعديل السجلات)
    const _afterEndRentPaid = _fullyEndedSealed ? payments.filter(p =>
        !p.allocations && !p.allocationKind && (p.type === 'أجرة يومية' || p.type === 'أجرة شهرية') && _payDate(p) && _payDate(p) > sealedUntil
    ).reduce((sum, p) => sum + _ubPaymentAmount(p), 0) : 0;
    
    // 🔧 FIX #028: الإجازة السنوية تُحتسب مثل دفعة إيجار (تخفّض التأخير وتقدّم "مسدد حتى")، وتظل محايدة على إجمالي الدين
    const oldDebtDetails = _ubNatural(driverId,driver,payments,asOf);
    const natural = oldDebtDetails.find(o=>o.naturalExpiry && o.contractId===currentRentId);
    const postEnd = natural ? payments.filter(p=>_ubPostEnd(p,natural.contractEnd)).reduce((s,p)=>s+_ubPaymentAmount(p),0) : 0;
    const annualLeaveTotal = payments.filter(p => (!sealedUntil || _payDate(p)>sealedUntil) && p.type === 'إجازة سنوية' && (!p.allocationKind || p.allocationKind === 'noncash')).reduce((sum, p) => sum + _ubPaymentAmount(p), 0);
    const _effectiveRentPaid = totalRentPaid + annualLeaveTotal;
    
    // الأجرة المتأخرة = المتوقع - (المدفوع + الإجازة السنوية)
    // The expired shortfall is represented by the obligation, never by both columns.
    const lateAmount = Math.max(0, _ubMoney(expectedRentTotal - _effectiveRentPaid + postEnd - (natural?.originalAmount||0)));
    
    // حساب رصيد السائق (إذا دفع أكثر من المطلوب)
    let driverBalance = Math.max(0, _effectiveRentPaid - postEnd - expectedRentTotal);
    
    // 2. حساب المخالفات (positive = driver owes, negative = driver paid)
    const violationPayments = payments.filter(p => 
        p.type === 'سداد مخالفة' || p.type === 'تحصيل مخالفة'
    );
    const violations = violationPayments.reduce((sum, p) => {
        const amount = parseFloat(p.amount || 0);
        // تحصيل مخالفة = السائق دفع (يقلل الدين)
        // سداد مخالفة = الشركة دفعت عن السائق (يزيد الدين)
        return p.type === 'تحصيل مخالفة' ? sum - amount : sum + amount;
    }, 0);
    
    // 3. حساب رسوم الإقامة (positive = driver owes, negative = driver paid)
    const residencyPayments = payments.filter(p => 
        p.type === 'سداد رسوم إقامة' || p.type === 'تحصيل رسوم إقامة'
    );
    const residencyFees = residencyPayments.reduce((sum, p) => {
        const amount = parseFloat(p.amount || 0);
        // تحصيل رسوم إقامة = السائق دفع (يقلل الدين)
        // سداد رسوم إقامة = الشركة دفعت عن السائق (يزيد الدين)
        return p.type === 'تحصيل رسوم إقامة' ? sum - amount : sum + amount;
    }, 0);
    
    // 4. حساب الديون القديمة (الديون المسجلة - المدفوعات)

    const hasDetailedOldDebt = oldDebtDetails.length > 0;
    const explicitOldDebtPayments = payments.filter(p => _ubPaymentParts(p).some(a => a.allocationKind === 'oldDebt' && a.obligationId));
    const legacyOldDebtPayments = payments.filter(p => !p.allocations && !p.allocationKind && p.type === 'دين قديم');
    const derivedOldDebtDetails = deriveOldDebtObligations(oldDebtDetails, payments);
    let detailedOldDebtTotal = 0;
    let detailedOldDebtPaid = 0;
    let detailedOldDebtCredit = 0;
    let legacySettlementPool = 0;
    const legacyPaidById = {};
    if (hasDetailedOldDebt) {
        legacySettlementPool = legacyOldDebtPayments.reduce((sum, p) => sum + _ubPaymentAmount(p), 0) + _afterEndRentPaid;
        derivedOldDebtDetails.forEach(obligation => {
            const openingRemaining = _ubMoney(obligation.derivedOpeningAmount);
            const implicit = natural && natural.id===obligation.id ? postEnd : 0;
            obligation.postEndPaid = implicit;
            const explicitPaid = _ubMoney(obligation.derivedPaidAmount + implicit);
            const legacyPaid = Math.min(Math.max(0, openingRemaining - explicitPaid), legacySettlementPool);
            legacySettlementPool = _ubMoney(legacySettlementPool - legacyPaid);
            const paid = _ubMoney(explicitPaid + legacyPaid);
            obligation.legacyPaid = legacyPaid;
            legacyPaidById[obligation.id] = legacyPaid;
            detailedOldDebtTotal += openingRemaining;
            detailedOldDebtPaid += Math.min(openingRemaining, paid);
            detailedOldDebtCredit += Math.max(0, paid - openingRemaining);
        });
        detailedOldDebtCredit += legacySettlementPool;
    }
    const oldDebtsInitial = hasDetailedOldDebt ? detailedOldDebtTotal : _ubMoney(driver.oldDebts || 0);
    const oldDebtPayments = hasDetailedOldDebt ? explicitOldDebtPayments : legacyOldDebtPayments;
    const oldDebtsPaid = hasDetailedOldDebt ? detailedOldDebtPaid : legacyOldDebtPayments.reduce((sum, p) => sum + _ubPaymentAmount(p), 0) + _afterEndRentPaid;
    const _oldDebtsRaw = _ubMoney(oldDebtsInitial - oldDebtsPaid);
    const oldDebts = Math.max(0, _oldDebtsRaw);
    // #025: فائض سداد الدين القديم (دُفع أكثر من المستحق) يتحوّل رصيداً فعلياً للسائق بدل ضياعه
    const _oldDebtCredit = Math.max(0, -_oldDebtsRaw);
    driverBalance += _oldDebtCredit + detailedOldDebtCredit;
    driverBalance += payments.reduce((s,p)=>s+_ubAllocatedAmount(p,['credit']),0);
    driverBalance += oldDebtDetails.filter(o=>o!==natural).reduce((s,o)=>s+_ubMoney(o.contractCredit),0);
    const settlementCoverage = natural ? Math.min(natural.originalAmount,postEnd+(derivedOldDebtDetails.find(o=>o.id===natural.id)?.derivedPaidAmount||0)+(legacyPaidById[natural.id]||0)) : 0;
    
    // 5. الإجازة السنوية: حُسبت أعلاه (FIX #028) ضمن "المدفوع الفعّال" فتنعكس على التأخير والدين معاً
    
    // 6. حساب السلف المستحقة (positive = سلفة مفتوحة, negative = تحصيل أكثر من السلفة)
    const advancePayments = payments.filter(p =>
        p.type === 'سلفة إلى السائق' || p.type === 'تحصيل سلفة من السائق'
    );
    const advanceBalance = advancePayments.reduce((sum, p) => {
        const amount = parseFloat(p.amount || 0);
        // سلفة إلى السائق = الشركة دفعت (يزيد الدين)
        // تحصيل سلفة من السائق = السائق دفع (ينقص الدين)
        return p.type === 'سلفة إلى السائق' ? sum + amount : sum - amount;
    }, 0);
    // رصيد السلف المستحق: لا يمكن أن يكون سالباً (التحقق يتم في نموذج الإدخال)
    const netAdvance = Math.max(0, advanceBalance);
    
    // 7. حساب إجمالي الدين
    totalDebt = lateAmount + violations + residencyFees + oldDebts + netAdvance - driverBalance;
    // ===== اشتقاق حقول العرض من الأرقام الموحّدة =====
    let _daysLate = 0;
    if (_contractTypeOut === 'monthly') _daysLate = _dailyWageOut > 0 ? Math.floor((lateAmount / _dailyWageOut) * 30) : 0;
    else _daysLate = _dailyWageOut > 0 ? Math.ceil(lateAmount / _dailyWageOut) : 0;
    let _paidUntil = new Date(_contractStartOut);
    const _completed = _dailyWageOut > 0 ? Math.floor((_effectiveRentPaid-postEnd+settlementCoverage) / _dailyWageOut) : 0;
    if (_contractTypeOut === 'monthly') _paidUntil = _addMonthsClamped(_paidUntil, _completed); // FIX #027
    else _paidUntil.setDate(_paidUntil.getDate() + _completed);
    let _status = 'منتظم';
    if (_daysLate > 7) _status = 'متأخر جداً'; else if (_daysLate > 3) _status = 'متأخر';
    if (_contractEnded) _status = totalDebt>0 ? 'منتهي — قيد التسوية' : 'منتهي — مسدد';
    if (_noContract) _status = 'بلا عقد'; // 🆕 #031
    return {
        totalDebt: Math.max(0, _ubMoney(totalDebt)),
        expectedRentTotal: expectedRentTotal,
        totalRentPaid: totalRentPaid,
        lateAmount: lateAmount,
        driverBalance: driverBalance,
        violations: violations,
        residencyFees: residencyFees,
        oldDebts: oldDebts, oldDebtsInitial,
        oldDebtDetails: derivedOldDebtDetails.map(o => {
            const remaining = Math.max(0, _ubMoney(o.derivedOpeningAmount - o.derivedPaidAmount - (o.postEndPaid||0) - (legacyPaidById[o.id] || 0)));
            return { ...o, originalAmount: _ubMoney(o.originalAmount), remainingAmount: remaining, status: remaining === 0 ? 'closed' : (remaining<o.derivedOpeningAmount ? 'partial' : 'open') };
        }),
        oldDebtPaid: oldDebtsPaid,
        netAdvance: netAdvance,
        annualLeaveTotal: annualLeaveTotal,
        daysLate: _daysLate,
        paidUntilDate: _noContract ? null : _paidUntil, // #031
        lastPayment: _lastPaymentOut,
        status: _status,
        dailyWage: _dailyWageOut,
        contractStart: _noContract ? null : _contractStartOut, // #031
        contractEnd: _contractEndOut,
        contractEnded: _contractEnded,
        daysAfterEnd: _daysAfterEnd,
        periods: _periods,            // 🆕 #029
        sealedPeriods: _sealedPeriods // 🆕 #029
    };
}

// Only an automatic settlement belonging to the still-unsealed term is live.
// A renewed or manually sealed term keeps its recorded principal forever.
function _ubDate(v) { return v && (v.toDate ? v.toDate() : new Date(v)); }
function _ubCovered(payments,start,end,contractId) {
    const active = payments.filter(p=>p.status!=='voided');
    const paid = _ubPeriodPaid(active,start,end,contractId);
    const leave = active.reduce((s,p)=>{
        const date = _ubPayDate(p);
        return p.type==='إجازة سنوية' && (!p.allocationKind || p.allocationKind==='noncash') && date && date>=start && date<=end ? s+_ubPaymentAmount(p) : s;
    },0);
    return {paid,leave,total:_ubMoney(paid+leave)};
}
function _ubNatural(driverId,driver,payments,asOf,create=false) {
    const list=(driver.oldDebtDetails||[]).map(o=>({...o}));
    const id=_ubCurrentContractId(driverId,driver);
    const start=_ubDate(driver.contractStartDate), end=_ubDate(driver.contractEndDate);
    if(!id || !start || !end || !(end>start)) return list;
    const key=id+'-closure';
    const prior=list.find(o=>o.contractId===id || o.id===key);
    if(prior && (prior.id!==key || !(prior.naturalExpiry || prior.note==='دين عقد منتهي — إنشاء تلقائي عند التسوية'))) return list;
    if(asOf<end) return prior ? list.filter(o=>o!==prior) : list;
    if(!create && !prior) return list;
    const monthly=driver.contractType==='monthly';
    const rate=_ubMoney(monthly?driver.monthlyPayment:driver.dailyRent||driver.dailyWage||driver.dailyFee);
    const expected=_ubMoney(rate*(monthly?_completedMonthsAnchored(start,end):Math.floor((end-start)/86400000)));
    const cover=_ubCovered(payments,start,end,id);
    const principal=_ubMoney(Math.max(0,expected-cover.total));
    // Scalar opening pre-dates the first automatic closure; never consume it as that closure.
    if(!prior?.naturalExpiry && _ubMoney(driver.oldDebts)>0 && list.every(o=>o===prior) && !(driver.contractHistory||[]).some(c=>c.sealed||c.carryOver!==undefined||c.transferredToOldDebts!==undefined)) {
        const legacy=driverId+'-legacy-opening';
        list.unshift({id:legacy,obligationId:legacy,contractId:legacy,contractType:'legacy',contractLabel:'دين قديم مستقل — يحتاج مراجعة المصدر',originalAmount:_ubMoney(driver.oldDebts),sourceNeedsReview:true,status:'open'});
    }
    const row=prior||{id:key,obligationId:key,contractId:id,contractLabel:`عقد ${id}`,createdAt:new Date(),adjustmentAmount:0,sourceNeedsReview:false,note:'دين عقد منتهي — إنشاء تلقائي عند التسوية'};
    if(prior && prior.originalAmount!==principal && prior.recordedPrincipal==null) row.recordedPrincipal=prior.originalAmount;
    Object.assign(row,{naturalExpiry:true,contractType:driver.contractType||'daily',contractStart:start,contractEnd:end,rate,expectedRent:expected,paidDuringContract:cover.paid,leaveCredit:cover.leave,contractCredit:_ubMoney(Math.max(0,cover.total-expected)),originalAmount:principal,remainingAmount:principal,status:principal?'open':'closed'});
    if(!prior) list.push(row);
    return list;
}
function ensureExpiredContractObligations(driverId,driver,payments,asOfDate){
    const asOf=_ubDate(asOfDate)||new Date();
    if(asOf<_ubDate(driver.contractEndDate)) return (driver.oldDebtDetails||[]).map(o=>({...o}));
    return _ubNatural(driverId,driver,payments||[],asOf,true);
}
function _ubOpeningForEdit(id,driver,all){
    const details=_ubNatural(id,driver,all.filter(p=>p.driverId===id),new Date());
    return details.length?_ubMoney(details.reduce((s,d)=>s+_ubObligationOpening(d),0)):_ubMoney(driver.oldDebts);
}
function _ubPreview(id,driver,payments,cutoff){
    const start=_ubDate(driver.contractStartDate), monthly=driver.contractType==='monthly';
    const rate=_ubMoney(monthly?driver.monthlyPayment:driver.dailyRent||driver.dailyWage);
    const units=monthly?_completedMonthsAnchored(start,cutoff):Math.max(0,Math.floor((cutoff-start)/86400000));
    const term=_ubCurrentContractId(id,driver), expected=_ubMoney(units*rate);
    const detail=calculateDriverDebtDetailed(id,driver,payments);
    const row=detail.oldDebtDetails.find(o=>o.contractId===term);
    const later=payments.filter(p=>p.status!=='voided' && _ubPostEnd(p,cutoff)).reduce((s,p)=>s+_ubPaymentAmount(p),0);
    const paid=_ubMoney(_ubCovered(payments,start,cutoff,term).total+later+(row?.derivedPaidAmount||0));
    return {expected,paid,other:_ubMoney(detail.oldDebts-(row?.remainingAmount||0)),periodLabel:`${units} ${monthly?'شهر':'يوم'} × ${rate.toFixed(3)} د.ك`};
}
function _ubPostEnd(p,end){return !p.allocations && !p.allocationKind && ['أجرة يومية','أجرة شهرية'].includes(p.type) && _ubPayDate(p)>end;}
function _ubOpenForPayment(id,driver,payments,date){
    const details=ensureExpiredContractObligations(id,driver,payments,date);
    const result=calculateDriverDebtDetailed(id,{...driver,oldDebtDetails:details},payments);
    return result.oldDebtDetails.filter(o=>o.remainingAmount>0 && !(o.naturalExpiry && _ubDate(date)<_ubDate(o.contractEnd)))
        .map(o=>({...o,derivedPaidAmount:_ubMoney(o.derivedOpeningAmount-o.remainingAmount)}));
}

function calculateDriverDebt(driverId, driver, driverPayments) {
    return calculateDriverDebtDetailed(driverId, driver, driverPayments).totalDebt;
}

// دالة موحدة لتحديث عرض الأرصدة
function updateBalanceDisplay(balances) {
    // تحديث الرصيد البنكي (حساب رامي)
    const bankBalanceElement = document.getElementById('bankBalance');
    if (bankBalanceElement) {
        bankBalanceElement.textContent = balances.bankBalance.toFixed(3) + ' د.ك';
        // تغيير اللون حسب الرصيد
        if (balances.bankBalance < 0) {
            bankBalanceElement.style.color = '#dc3545'; // أحمر للرصيد السالب
        } else {
            bankBalanceElement.style.color = '#28a745'; // أخضر للرصيد الموجب
        }
    }

    // تحديث رصيد بنك وربه
    const warbaBalanceElement = document.getElementById('warbaBalance');
    if (warbaBalanceElement) {
        warbaBalanceElement.textContent = balances.warbaBalance.toFixed(3) + ' د.ك';
        // تغيير اللون حسب الرصيد
        if (balances.warbaBalance < 0) {
            warbaBalanceElement.style.color = '#dc3545'; // أحمر للرصيد السالب
        } else {
            warbaBalanceElement.style.color = '#28a745'; // أخضر للرصيد الموجب
        }
    }

    // تحديث رصيد الرواتب
    const salaryBalanceElement = document.getElementById('salaryBalance');
    if (salaryBalanceElement) {
        salaryBalanceElement.textContent = balances.salaryBalance.toFixed(3) + ' د.ك';
        // تغيير اللون حسب الرصيد
        if (balances.salaryBalance < 0) {
            salaryBalanceElement.style.color = '#dc3545'; // أحمر للرصيد السالب
        } else {
            salaryBalanceElement.style.color = '#28a745'; // أخضر للرصيد الموجب
        }
    }

    // تحديث ديون السائقين (للتوافق مع الصفحات القديمة)
    const driverDebtsElement = document.getElementById('driverDebts');
    if (driverDebtsElement) {
        driverDebtsElement.textContent = balances.totalDriverDebts.toFixed(3) + ' د.ك';
        // ديون السائقين دائماً باللون الأحمر إذا كانت أكبر من صفر
        if (balances.totalDriverDebts > 0) {
            driverDebtsElement.style.color = '#dc3545';
        } else {
            driverDebtsElement.style.color = '#28a745';
        }
    }

    // تحديث إجمالي الديون (الاسم الجديد)
    const totalDebtElement = document.getElementById('totalDebt');
    if (totalDebtElement) {
        totalDebtElement.textContent = balances.totalDriverDebts.toFixed(3) + ' د.ك';
        // ديون السائقين دائماً باللون الأحمر إذا كانت أكبر من صفر
        if (balances.totalDriverDebts > 0) {
            totalDebtElement.style.color = '#dc3545';
        } else {
            totalDebtElement.style.color = '#28a745';
        }
    }

    // تحديث إجمالي الإيرادات
    const totalRevenuesElement = document.getElementById('totalRevenues');
    if (totalRevenuesElement) {
        totalRevenuesElement.textContent = balances.totalRevenues.toFixed(3) + ' د.ك';
        totalRevenuesElement.style.color = '#28a745'; // أخضر للإيرادات
    }

    // تحديث إجمالي المصروفات
    const totalExpensesElement = document.getElementById('totalExpenses');
    if (totalExpensesElement) {
        totalExpensesElement.textContent = balances.totalExpenses.toFixed(3) + ' د.ك';
        totalExpensesElement.style.color = '#dc3545'; // أحمر للمصروفات
    }
}

// دالة لحساب صافي الربح/الخسارة
function calculateNetProfit(balances) {
    return balances.totalRevenues - balances.totalExpenses;
}

// دالة لتحديث عرض صافي الربح
function updateNetProfitDisplay(balances) {
    const netProfitElement = document.getElementById('netProfit');
    if (netProfitElement) {
        const netProfit = calculateNetProfit(balances);
        netProfitElement.textContent = netProfit.toFixed(3) + ' د.ك';
        
        // تغيير اللون حسب الربح/الخسارة
        if (netProfit < 0) {
            netProfitElement.style.color = '#dc3545'; // أحمر للخسارة
        } else {
            netProfitElement.style.color = '#28a745'; // أخضر للربح
        }
    }
}

// دالة لتطبيق تجديد الإقامة التلقائي (30 دينار سنوياً)
async function applyAnnualResidencyRenewal(db, drivers) {
    const currentYear = new Date().getFullYear();
    
    for (const driver of drivers) {
        // التحقق من آخر تجديد إقامة للسائق
        const lastRenewal = await getLastResidencyRenewal(db, driver.id, currentYear);
        
        if (!lastRenewal) {
            // إضافة رسوم تجديد الإقامة التلقائية
            const renewalPayment = {
                driverId: driver.id,
                type: 'سداد رسوم إقامة',
                amount: 30.000,
                date: `${currentYear}-01-01`,
                description: `تجديد إقامة تلقائي - ${currentYear}`,
                notes: 'تجديد تلقائي سنوي',
                timestamp: firebase.firestore.FieldValue.serverTimestamp()
            };
            
            await db.collection('driverPayments').add(renewalPayment);
        }
    }
}

// دالة للتحقق من آخر تجديد إقامة
async function getLastResidencyRenewal(db, driverId, year) {
    const snapshot = await db.collection('driverPayments')
        .where('driverId', '==', driverId)
        .where('type', '==', 'سداد رسوم إقامة')
        .where('date', '>=', `${year}-01-01`)
        .where('date', '<=', `${year}-12-31`)
        .get();
    
    return !snapshot.empty;
}



// دالة حساب رصيد السائق الذكي
function calculateDriverBalance(driverId, driverPayments, dailyRate) {
    if (!driverPayments || !dailyRate) return 0;
    
    // فلترة دفعات السائق المحدد
    const payments = driverPayments.filter(payment => payment.driverId === driverId);
    
    // ترتيب الدفعات حسب التاريخ (الأقدم أولاً)
    payments.sort((a, b) => {
        const dateA = new Date(a.date || a.timestamp);
        const dateB = new Date(b.date || b.timestamp);
        return dateA - dateB;
    });
    
    let currentBalance = 0;
    
    // حساب الرصيد من جميع الدفعات
    payments.forEach(payment => {
        const amount = parseFloat(payment.amount) || 0;
        
        // فقط دفعات الأجرة تؤثر على الرصيد
        if (payment.type === 'أجرة يومية' || payment.type === 'أجرة شهرية') {
            currentBalance += amount;
            
            // تطبيق قاعدة الحد الأقصى (لا يتعدى الأجرة اليومية)
            while (currentBalance >= dailyRate) {
                currentBalance -= dailyRate;
                // هنا يتم تسجيل يوم مدفوع (يمكن إضافة منطق إضافي لاحقاً)
            }
        }
    });
    
    return currentBalance;
}

// دالة حساب عدد الأيام المدفوعة من الرصيد
function calculatePaidDaysFromBalance(driverId, driverPayments, dailyRate) {
    if (!driverPayments || !dailyRate) return 0;
    
    const payments = driverPayments.filter(payment => 
        payment.driverId === driverId && (payment.type === 'أجرة يومية' || payment.type === 'أجرة شهرية')
    );
    
    const totalPaid = payments.reduce((sum, payment) => sum + (parseFloat(payment.amount) || 0), 0);
    return Math.floor(totalPaid / dailyRate);
}

