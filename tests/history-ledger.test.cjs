const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const audit = require('../audit-history.js');
const { createLoader, renderCard, mount, route } = require('../history-ledger.js');

function firestore(docs, options = {}) {
    const queries = [];
    let pending;
    let fail = false;
    const db = { collection(name) {
        assert.equal(name, 'editHistory');
        return { orderBy(field, direction) {
            const q = { field, direction, cursor: null, count: null };
            queries.push(q);
            const chain = {
                startAfter(doc) { q.cursor = doc; return chain; },
                limit(n) { q.count = n; return chain; },
                async get() {
                    if (fail) { fail = false; throw new Error('permission denied'); }
                    if (pending) await pending;
                    let list = field === 'timestamp'
                        ? docs.filter(d => d.data().timestamp).slice().reverse() : docs;
                    if (q.cursor) list = list.slice(list.findIndex(d => d.id === q.cursor.id) + 1);
                    list = list.slice(0, q.count);
                    return { docs: list };
                }
            };
            return chain;
        } };
    } };
    return { db, queries, failNext: () => { fail = true; },
        pause: promise => { pending = promise; }, resume: () => { pending = null; } };
}
const doc = (id, value) => ({ id, data: () => value });
const auth = { currentUser: { uid: 'reader' }, onAuthStateChanged() { return () => {}; } };
const entries = [
    doc('a', { action: 'edit', timestamp: new Date('2024-01-01'), field: 'amount', oldValue: 1, newValue: 2 }),
    doc('b', { action: 'edit' }),
    doc('c', { action: 'create', timestamp: new Date('2024-02-01') })
];

test('latest chronological browsing and separate ID ASC scan include undated records once', async () => {
    const stub = firestore(entries);
    const loader = createLoader({ db: stub.db, auth, audit, documentId: 'DOC_ID', batchSize: 2 });
    assert.equal(await loader.page('recent'), true);
    assert.deepEqual(loader.sorted().map(e => e.id), ['c', 'a']);
    assert.equal(loader.streams.recent.done, false);
    await loader.page('legacy');
    await loader.page('legacy');
    assert.deepEqual(loader.sorted().map(e => e.id), ['c', 'a', 'b']);
    assert.equal(loader.count, 3);
    assert.equal(loader.streams.legacy.done, true);
    assert.deepEqual(stub.queries.map(q => [q.field, q.direction]), [
        ['timestamp', 'desc'], ['DOC_ID', 'asc'], ['DOC_ID', 'asc']
    ]);
    assert.equal(stub.queries[2].cursor.id, 'b');
});

test('failure preserves cursor and records, retry works; unauthenticated state is explicit', async () => {
    const stub = firestore(entries);
    const loader = createLoader({ db: stub.db, auth, audit, documentId: 'DOC_ID', batchSize: 2 });
    await loader.page('recent');
    stub.failNext();
    assert.equal(await loader.page('recent'), false);
    assert.equal(loader.state, 'error');
    assert.match(loader.error, /permission denied/);
    assert.equal(loader.count, 2);
    assert.equal(loader.streams.recent.cursor.id, 'a');
    assert.equal(await loader.retry(), true);
    assert.equal(loader.streams.recent.done, true);
    const loggedOut = createLoader({ db: stub.db, auth: { currentUser: null,
        onAuthStateChanged(fn) { queueMicrotask(() => fn(null)); return () => {}; } }, audit, documentId: 'DOC_ID' });
    assert.equal(await loggedOut.page('recent'), false);
    assert.equal(loggedOut.state, 'auth');
});

test('full scan can be stopped without incorporating an in-flight page', async () => {
    const stub = firestore(entries);
    let release;
    stub.pause(new Promise(resolve => { release = resolve; }));
    const loader = createLoader({ db: stub.db, auth, audit, documentId: 'DOC_ID', batchSize: 2 });
    const scan = loader.scanAll();
    await new Promise(resolve => setImmediate(resolve));
    loader.cancel();
    stub.resume(); release();
    await scan;
    assert.equal(loader.count, 0);
    assert.equal(loader.streams.recent.batches, 0);
    assert.equal(loader.scanning, false);
    assert.equal(await loader.page('recent'), true);
});

test('sign-out and user switch clear rows, cursors, and reject stale in-flight results', async () => {
    const stub = firestore(entries);
    const session = {
        currentUser: { uid: 'first' }, listeners: [],
        onAuthStateChanged(fn) { this.listeners.push(fn); return () => {}; },
        change(user) { this.currentUser = user; this.listeners.forEach(fn => fn(user)); }
    };
    const loader = createLoader({ db: stub.db, auth: session, audit, documentId: 'DOC_ID', batchSize: 2 });
    await loader.page('recent');
    assert.equal(loader.count, 2);
    assert.ok(loader.streams.recent.cursor);
    session.change(null);
    assert.equal(loader.count, 0);
    assert.equal(loader.streams.recent.cursor, null);
    assert.equal(loader.state, 'auth');
    let release;
    stub.pause(new Promise(resolve => { release = resolve; }));
    session.change({ uid: 'second' }); // automatically starts fresh load
    await new Promise(resolve => setImmediate(resolve));
    session.change(null); // pending request must not repopulate old/new results
    stub.resume(); release();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(loader.count, 0);
    assert.equal(loader.state, 'auth');
    assert.equal(loader.streams.recent.batches, 0);
    session.change({ uid: 'third' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(loader.count, 2);
    assert.equal(loader.streams.recent.batches, 1);
});

test('renderer escapes recorded text, limits technical detail and links only supported routes', () => {
    const html = renderCard(audit.normalize({
        action: 'edit', recordType: 'expense', description: '<img src=x onerror=alert(1)>',
        editReason: 'تصحيح', changes: [{ field: 'amount', oldValue: 1, newValue: 2 }],
        editedBy: 'RAMI', recordId: 'a1', timestamp: null
    }, 'event1'), audit);
    assert.match(html, /قبل: 1/);
    assert.match(html, /بعد: 2/);
    assert.match(html, /الوقت غير مسجل/);
    assert.match(html, /expenses.html/);
    assert.doesNotMatch(html, /<img/);
    assert.ok(html.indexOf('معرّف الحدث') > html.indexOf('<details>'));
    assert.equal(route({ recordType: 'driverPayment', driverId: 'a & b' }),
        'driver-payments.html?driverId=a%20%26%20b');
    const privateHtml = renderCard(audit.normalize({
        action: 'edit', recordType: 'ownerNote', editReason: 'private text',
        changes: [{ field: 'note', oldValue: 'private text', newValue: 'private text' }]
    }, 'private-id'), audit);
    assert.doesNotMatch(privateHtml, /private text|private-id/);
    const many = renderCard(audit.normalize({
        changes: Array.from({ length: 10 }, (_, i) => ({
            field: `field${i}`, oldValue: `old${i}`, newValue: `new${i}`
        }))
    }, 'many'), audit);
    assert.match(many, /عرض بقية التغييرات \(2\)/);
    assert.match(many, /new9/);
});

test('UI displays loaded-only counts, filters and paginates without inventing totals', async () => {
    const elements = new Map();
    function element(id) {
        if (!elements.has(id)) elements.set(id, {
            id, value: '', disabled: false, hidden: false, textContent: '', innerHTML: '',
            listeners: {}, replaceChildren(...children) { this.options = children; },
            addEventListener(type, fn) { this.listeners[type] = fn; },
            querySelectorAll() { return []; }
        });
        return elements.get(id);
    }
    const document = { getElementById: element, createElement: () => ({ value: '', textContent: '' }) };
    const docs = Array.from({ length: 22 }, (_, i) => doc(String(i), {
        action: i % 2 ? 'edit' : 'create', recordType: 'expense',
        timestamp: i === 0 ? new Date('2024-01-01T21:00:00Z') :
            new Date(Date.UTC(2024, 0, i + 1)), description: `entry ${i}`
    }));
    const stub = firestore(docs);
    const loader = mount({ db: stub.db, auth, audit, documentId: 'DOC_ID', document,
        canRestore: () => false, restore: () => {} });
    // mount initiates a request; allow it to complete.
    await new Promise(resolve => setImmediate(resolve));
    assert.match(element('ledgerCount').textContent, /المحمّل: 22 سجل/);
    assert.match(element('ledgerCount').textContent, /ليس العدد الكلي/);
    assert.match(element('ledgerCount').textContent, /النتائج المطابقة في المحمّل: 11/);
    assert.match(element('ledgerPage').textContent, /1 من 1/);
    element('ledgerView').value = 'all';
    element('ledgerView').listeners.input();
    assert.match(element('ledgerCount').textContent, /النتائج المطابقة في المحمّل: 22/);
    assert.match(element('ledgerPage').textContent, /1 من 2/);
    element('ledgerNext').onclick();
    assert.match(element('ledgerPage').textContent, /2 من 2/);
    element('ledgerSearch').value = 'entry 1';
    element('ledgerSearch').listeners.input();
    assert.match(element('ledgerCount').textContent, /النتائج المطابقة في المحمّل: 11/);
    assert.match(element('ledgerPage').textContent, /1 من 1/);
    assert.equal(loader.count, 22);
    element('ledgerSearch').value = '';
    element('ledgerFrom').value = '2024-01-02';
    element('ledgerTo').value = '2024-01-02';
    element('ledgerFrom').listeners.input();
    // 2024-01-01T21:00 UTC is January 2 in Kuwait, not January 1.
    assert.equal(require('../history-ledger.js').kuwaitDay(new Date('2024-01-01T21:00:00Z')), '2024-01-02');
    assert.match(element('ledgerCount').textContent, /النتائج المطابقة في المحمّل: 2/);
});

test('undated-only view finds scanned events and date range excludes them explicitly', async () => {
    const elements = new Map();
    function get(id) {
        if (!elements.has(id)) elements.set(id, {
            value: '', textContent: '', innerHTML: '', hidden: false,
            replaceChildren() {}, querySelectorAll() { return []; },
            addEventListener(type, fn) { this.input = fn; }
        });
        return elements.get(id);
    }
    const document = { getElementById: get, createElement: () => ({}) };
    const stub = firestore(entries);
    const loader = mount({ db: stub.db, auth, audit, documentId: 'DOC_ID', document,
        canRestore: () => false, restore: () => {} });
    await new Promise(resolve => setImmediate(resolve));
    await loader.page('legacy');
    get('ledgerTime').value = 'undated';
    get('ledgerTime').input();
    assert.match(get('ledgerCount').textContent, /النتائج المطابقة في المحمّل: 1/);
    assert.match(get('ledgerCards').innerHTML, /الوقت غير مسجل/);
    get('ledgerFrom').value = '2024-01-01';
    get('ledgerFrom').input();
    assert.match(get('ledgerCount').textContent, /النتائج المطابقة في المحمّل: 0/);
});

test('UI shows failed load and retry, then a genuine empty result', async () => {
    const elements = new Map();
    function get(id) {
        if (!elements.has(id)) elements.set(id, {
            value: '', textContent: '', innerHTML: '', hidden: false,
            replaceChildren() {}, querySelectorAll() { return []; },
            addEventListener() {}
        });
        return elements.get(id);
    }
    const document = { getElementById: get, createElement: () => ({}) };
    const stub = firestore([]);
    stub.failNext();
    const loader = mount({ db: stub.db, auth, audit, documentId: 'DOC_ID', document,
        canRestore: () => false, restore: () => {} });
    await new Promise(resolve => setImmediate(resolve));
    assert.match(get('ledgerStatus').textContent, /تعذر تحميل/);
    assert.doesNotMatch(get('ledgerStatus').textContent, /permission denied/);
    assert.match(get('ledgerErrorText').textContent, /permission denied/);
    assert.equal(get('ledgerRetry').hidden, false);
    assert.match(get('ledgerCards').textContent, /تعذر تحميل/);
    await loader.retry();
    assert.equal(loader.state, 'empty');
    assert.equal(get('ledgerRetry').hidden, true);
    assert.match(get('ledgerCards').textContent, /لا توجد تغييرات مطابقة/);
    assert.match(get('ledgerCards').textContent, /عرض الإضافات أيضاً/);
});

test('restore requires owner and reason; confirmed preview writes reason atomically', async () => {
    const html = fs.readFileSync(require.resolve('../edit-history.html'), 'utf8');
    const inline = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
        .map(m => m[1]).find(s => s.includes('commitDeletedRecordRestore'));
    const writes = [];
    const item = { id: 'history1', action: 'delete', recordType: 'expense', recordId: 'expense1',
        fullSnapshot: { amount: 25, description: 'تصحيح حساب' } };
    let user = { uid: 'owner1', email: 'f5h5d_q8@hotmail.com' };
    let reason = '';
    let preview = '';
    const db = {
        collection(name) {
            return { doc(id) { return { id: id || 'newAudit', collection: name }; } };
        },
        async runTransaction(fn) {
            const tx = {
                async get(ref) {
                    return ref.collection === 'editHistory'
                        ? { exists: true, id: item.id, data: () => item }
                        : { exists: false };
                },
                set(ref, data) { writes.push({ kind: 'set', ref, data }); },
                update(ref, data) { writes.push({ kind: 'update', ref, data }); }
            };
            return fn(tx);
        }
    };
    const firebase = {
        initializeApp() {}, auth: () => ({ currentUser: user }),
        firestore: Object.assign(() => db, {
            FieldPath: { documentId: () => 'DOC_ID' },
            FieldValue: { serverTimestamp: () => 'SERVER_TIME' }
        })
    };
    const context = vm.createContext({
        firebase, AuditHistory: audit, HistoryLedger: { mount: () => ({ refreshItem() {} }) },
        document: {}, localStorage: { getItem: () => null },
        prompt: () => reason, confirm: message => { preview = message; return true; },
        alert() {}
    });
    vm.runInContext(inline, context);
    user = { uid: 'accountant', email: 'other@example.com' };
    await vm.runInContext('restoreRecord', context)(item);
    assert.equal(writes.length, 0);
    user = { uid: 'owner1', email: 'f5h5d_q8@hotmail.com' };
    await vm.runInContext('restoreRecord', context)(item);
    assert.equal(writes.length, 0, 'blank reason prevents writes');
    reason = 'تصحيح حذف بالخطأ';
    await vm.runInContext('restoreRecord', context)(item);
    assert.match(preview, /25/);
    assert.match(preview, /تصحيح حساب/);
    assert.match(preview, /مصروف/);
    assert.equal(writes.length, 3);
    assert.equal(writes.find(w => w.ref.collection === 'editHistory' && w.kind === 'set').data.editReason, reason);
});