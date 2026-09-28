const test = require('node:test');
const assert = require('node:assert/strict');
const audit = require('../audit-history.js');

test('payment amount has neutral meaning, never an inferred debt change', () => {
    const html = audit.renderEvent({
        id:'p1', recordType:'driverPayment', action:'edit', editedBy:'مدير',
        driverName:'سائق', editReason:'تصحيح', changes:[{field:'amount',oldValue:100,newValue:125}]
    });
    assert.match(html, /عملية مالية/);
    assert.match(html, /مبلغ العملية المسجل \(ليس فرق الدين\): الفرق 25/);
    assert.doesNotMatch(html, /فرق الدين المسجل صراحةً/);
    assert.match(html, /قيم تغيير محفوظة؛ اللقطات التاريخية غير متاحة/);
    assert.match(html, /القيمة الحالية غير مرفقة/);
});

test('company charge and transfers are not represented as cash income', () => {
    const companyCharge = audit.renderEvent({
        recordType:'driverPayment', action:'edit', type:'سداد مخالفة company charge',
        changes:[{field:'amount',oldValue:50,newValue:70}]
    });
    const transferPayment = audit.renderEvent({
        recordType:'driverPayment', action:'transferStatus',
        changes:[{field:'amount',oldValue:70,newValue:80}]
    });
    const transferRevenue = audit.renderEvent({
        recordType:'revenue', action:'transferStatus',
        changes:[{field:'amount',oldValue:100,newValue:120}]
    });
    const editedTransfer = audit.renderEvent({
        recordType:'revenue', action:'edit',
        changes:[{field:'type',oldValue:'عادي',newValue:'تحويل'}, {field:'amount',oldValue:100,newValue:120}]
    });
    for (const html of [companyCharge, transferPayment, transferRevenue, editedTransfer]) {
        assert.match(html, /مبلغ العملية المسجل \(ليس فرق الدين\)/);
        assert.doesNotMatch(html, /النقد المسجل|الإيراد المسجل/);
    }
});

test('revenue and explicit debt evidence stay separate', () => {
    const html = audit.renderEvent({
        recordType:'revenue', action:'edit', debtBefore:80, debtAfter:75,
        fullSnapshotBefore:{amount:10}, fullSnapshotAfter:{amount:20}
    });
    assert.match(html, /الإيراد المسجل \(ليس فرق الدين\): الفرق 10/);
    assert.match(html, /فرق الدين المسجل صراحةً: -5/);
    assert.match(html, /لقطات تاريخية محفوظة: قبل \/ بعد/);
});

test('old debts and carry over have precise labels, and stored debt pair remains explicit', () => {
    const html = audit.renderEvent({
        recordType:'driver', action:'edit', debtBefore:90, debtAfter:95,
        changes:[
            {field:'oldDebts',oldValue:10,newValue:13},
            {field:'carryOver',oldValue:20,newValue:22}
        ]
    });
    assert.match(html, /ديون قديمة — التغير المسجل: الفرق 3/);
    assert.match(html, /الدين المرحّل — التغير المسجل: الفرق 2/);
    assert.match(html, /فرق الدين المسجل صراحةً: 5/);
    assert.doesNotMatch(html, /إجمالي الدين المسجل/);
});

test('technical details and raw evidence are collapsed and escaped', () => {
    const html = audit.renderEvent({
        id:'<bad>', editedBy:'<script>', recordType:'driver', action:'edit',
        changes:[{field:'driverId',oldValue:'x',newValue:'y'}, {field:'name',oldValue:'أ',newValue:'ب'}]
    });
    assert.match(html, /عملية غير مالية/);
    assert.match(html, /<details><summary>حقول تقنية ومراجع \(1\)<\/summary>/);
    assert.match(html, /<details><summary>الدليل الكامل المحفوظ<\/summary>/);
    assert.match(html, /&lt;script&gt;/);
    assert.doesNotMatch(html, /<script>/);
});

test('missing historical sides remain unknown, without filling from current', () => {
    const html = audit.renderEvent({
        recordType:'payment', action:'create', currentSnapshot:{amount:999},
        fullSnapshotAfter:{amount:50}
    });
    assert.match(html, /لقطات تاريخية محفوظة: قبل غير متاح \/ بعد/);
    assert.match(html, /قيمة حالية مرفقة؛ ليست رصيداً تاريخياً/);
    assert.match(html, /الجانب غير المحفوظ غير معروف/);
    assert.doesNotMatch(html, /الفرق 949/);
});