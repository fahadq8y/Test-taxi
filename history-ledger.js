/* Read-only history browser. Separate from the owner audit renderer. */
(function (root) {
    'use strict';
    const privateType = e => ['ownerNote', 'ownerFollowup', 'ownerNotes'].includes(e.recordType);
    const sensitive = key => /password|secret|token|credential|private|ownerNote|followUp/i.test(key);
    const text = (value, audit) => value === undefined || value === null || value === ''
        ? 'غير محفوظ' : typeof value === 'object'
            ? (audit.date(value) && (typeof value.toDate === 'function' || typeof value.seconds === 'number')
                ? audit.date(value).toLocaleString('ar-KW') : 'تفاصيل محفوظة')
            : String(value);
    const escaped = (value, audit) => audit.escape(text(value, audit));
    const kuwaitDay = date => {
        const parts = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Kuwait', year: 'numeric', month: '2-digit', day: '2-digit'
        }).formatToParts(date);
        const value = type => parts.find(part => part.type === type).value;
        return `${value('year')}-${value('month')}-${value('day')}`;
    };
    const route = e => {
        const pages = {
            revenue: 'revenues.html', expense: 'expenses.html', driverPayment: 'driver-payments.html',
            driver: 'drivers.html', contract: 'drivers.html', oldDebts: 'drivers.html',
            archive: 'archived-drivers.html', restore: 'drivers.html', user: 'user-management.html'
        };
        const page = pages[e.recordType];
        if (!page) return null;
        // Only driver-payments.html supports this query parameter.
        return page === 'driver-payments.html' && e.driverId
            ? page + '?driverId=' + encodeURIComponent(String(e.driverId)) : page;
    };
    function searchable(e, audit) {
        if (privateType(e)) return '';
        return [e.driverName, e.description, e.refNum, e.editReason,
            ...(audit.operationSummary ? [audit.operationSummary(e).title,...audit.operationSummary(e).facts.map(f=>f.value)] : []),
            ...audit.comparison(e).filter(c => !String(c.field).split('.').some(sensitive))
                .flatMap(c => [c.field, c.fieldLabel, c.oldValue, c.newValue]
                    .filter(v => v == null || typeof v !== 'object'))]
            .filter(v => v != null).join(' ').toLowerCase();
    }
    function renderCard(e, audit) {
        const safe = audit.escape, hidden = privateType(e);
        const changes = hidden ? [] : audit.comparison(e).filter(c => !String(c.field).split('.').some(sensitive));
        const visible = changes.slice(0, 8);
        const date = audit.date(e.timestamp);
        const title = hidden ? 'تغيير محفوظ' : `${audit.label(e.action)} · ${audit.label(e.recordType)}`;
        const description = hidden ? '' : (e.driverName || e.description || e.refNum || '');
        const reason = hidden ? 'غير معروض هنا' : text(e.editReason, audit);
        const link = hidden ? null : route(e);
        const changeRow = c => `<div><strong>${safe(c.fieldLabel || c.field.split('.').map(audit.label).join(' / ') || 'التغيير')}:</strong>
                <span>قبل: ${escaped(c.oldValue, audit)}</span><span>بعد: ${escaped(c.newValue, audit)}</span></div>`;
        if(!hidden&&audit.operationSummary) return `<article class="ledger-card">
            <div class="ledger-heading"><h3>${safe(audit.operationSummary(e).title)}</h3><time>${safe(date?date.toLocaleString('ar-KW',{timeZone:'Asia/Kuwait'}):'الوقت غير مسجل')}</time></div>
            ${audit.operationBody(e,false)}
            <div class="ledger-actions">${link?`<a href="${safe(link)}">فتح صفحة السجل</a>`:''}</div>
            <details><summary>تفاصيل إضافية ومراجع</summary>
            <p>المستخدم المسجّل: ${escaped(e.editedBy,audit)}</p>
            <p>مرجع السجل: ${escaped(e.recordId,audit)}</p>
            <p>معرّف الحدث: ${escaped(e.id,audit)}</p>
            <p>الصفحة المصدر: ${escaped(e.source,audit)}</p>
            ${changes.map(changeRow).join('')}
            </details></article>`;
        return `<article class="ledger-card">
            <div class="ledger-heading"><h3>${safe(title)}</h3><time>${safe(date ? date.toLocaleString('ar-KW', { timeZone: 'Asia/Kuwait' }) : 'الوقت غير مسجل')}</time></div>
            ${description ? `<p>${safe(description)}</p>` : ''}
            <p><strong>السبب:</strong> ${safe(reason)}</p>
            ${visible.length ? `<div class="ledger-changes">${visible.map(changeRow).join('')}</div>`
                : '<p>قبل / بعد: غير محفوظين لهذا الحدث</p>'}
            ${changes.length > visible.length ? `<details><summary>عرض بقية التغييرات (${changes.length - visible.length})</summary>
                <div class="ledger-changes">${changes.slice(8).map(changeRow).join('')}</div></details>` : ''}
            <div class="ledger-actions">${link ? `<a href="${safe(link)}">فتح صفحة السجل</a>` : ''}
                <details><summary>تفاصيل المرجع</summary>
                    <p>المستخدم: ${hidden ? 'غير معروض هنا' : escaped(e.editedBy, audit)}</p>
                    <p>مرجع السجل: ${hidden ? 'غير معروض هنا' : escaped(e.recordId, audit)}</p>
                    <p>معرّف الحدث: ${hidden ? 'غير معروض هنا' : escaped(e.id, audit)}</p>
                    <p>الصفحة المصدر: ${hidden ? 'غير معروض هنا' : escaped(e.source, audit)}</p>
                </details></div></article>`;
    }
    function createLoader({ db, auth, audit, documentId, batchSize = 100, onChange = () => {} }) {
        const items = new Map();
        const streams = {
            recent: { cursor: null, done: false, batches: 0 },
            legacy: { cursor: null, done: false, batches: 0 }
        };
        let busy = false, scanning = false, generation = 0, error = '', state = 'loading', failedMode = 'recent';
        let identity = auth.currentUser?.uid || null;
        const emit = () => onChange(api);
        async function signedIn() {
            if (auth.currentUser) return auth.currentUser;
            return new Promise((resolve, reject) => {
                let stop;
                stop = auth.onAuthStateChanged(user => {
                    resolve(user);
                    if (stop) stop();
                    else queueMicrotask(() => stop?.());
                }, reject);
            });
        }
        async function page(mode) {
            if (!['recent', 'legacy'].includes(mode)) throw new Error('نطاق غير معروف');
            if (busy || streams[mode].done) return false;
            busy = true; state = 'loading'; error = ''; failedMode = mode; emit();
            const token = generation;
            try {
                const user = await signedIn();
                if (token !== generation || (auth.currentUser?.uid || null) !== (user?.uid || null)) return false;
                if (!user) { state = 'auth'; return false; }
                const stream = streams[mode];
                // A single-field timestamp index returns newest dated events. Firestore
                // omits missing timestamp fields: the separate ID ASC scan covers them.
                let query = db.collection('editHistory').orderBy(
                    mode === 'recent' ? 'timestamp' : documentId,
                    mode === 'recent' ? 'desc' : 'asc');
                if (stream.cursor) query = query.startAfter(stream.cursor);
                const snap = await query.limit(batchSize).get();
                if (token !== generation || (auth.currentUser?.uid || null) !== user.uid) return false;
                snap.docs.forEach(doc => {
                    if (!items.has(doc.id)) items.set(doc.id, audit.normalize(doc.data(), doc.id));
                });
                stream.cursor = snap.docs[snap.docs.length - 1] || stream.cursor;
                stream.batches++;
                stream.done = snap.docs.length < batchSize;
                state = items.size ? 'ready' : 'empty';
                return true;
            } catch (e) {
                if (token === generation) { state = 'error'; error = e.message || String(e); }
                return false;
            } finally {
                if (token === generation) { busy = false; emit(); }
            }
        }
        async function scanAll() {
            if (busy || scanning) return;
            scanning = true; const token = generation; emit();
            try {
                for (const mode of ['recent', 'legacy']) {
                    while (token === generation && !streams[mode].done) {
                        if (!await page(mode)) return;
                    }
                }
            } finally { if (token === generation) { scanning = false; emit(); } }
        }
        function cancel() {
            generation++;
            scanning = false;
            busy = false;
            if (state === 'loading') state = items.size ? 'ready' : 'empty';
            emit();
        }
        function sorted() {
            return [...items.values()].sort((a, b) =>
                (audit.date(b.timestamp)?.getTime() ?? -Infinity) -
                (audit.date(a.timestamp)?.getTime() ?? -Infinity) ||
                String(a.id).localeCompare(String(b.id)));
        }
        const api = {
            page, scanAll, cancel, sorted,
            retry: () => page(failedMode),
            refreshItem(id) { const item = items.get(id); if (item) item.restoredAt = true; emit(); },
            get state() { return state; }, get error() { return error; },
            get busy() { return busy; }, get scanning() { return scanning; },
            get streams() { return streams; }, get count() { return items.size; }
        };
        // Keep the listener for the life of this page. Never show a prior account's
        // results or reuse its cursors, even if a request finishes after sign-out.
        auth.onAuthStateChanged(user => {
            const next = user?.uid || null;
            if (identity === next) return;
            identity = next;
            generation++;
            busy = false; scanning = false; error = '';
            items.clear();
            for (const stream of Object.values(streams)) {
                stream.cursor = null; stream.done = false; stream.batches = 0;
            }
            state = next ? 'loading' : 'auth';
            emit();
            if (next) api.page('recent');
        }, e => { state = 'error'; error = e.message || String(e); emit(); });
        return api;
    }
    function mount({ db, auth, audit, documentId, document, canRestore, restore }) {
        const el = id => document.getElementById(id);
        let currentPage = 1;
        const size = 20;
        let loader;
        const filters = ['ledgerSearch', 'ledgerAction', 'ledgerType', 'ledgerFrom', 'ledgerTo', 'ledgerTime', 'ledgerView'];
        function render() {
            const all = loader.sorted();
            const option = (label, value) => {
                const node = document.createElement('option');
                node.textContent = label; node.value = value;
                return node;
            };
            for (const [id, key] of [['ledgerAction', 'action'], ['ledgerType', 'recordType']]) {
                const select = el(id), selected = select.value;
                const options = [...new Set(all.map(e => e[key]).filter(Boolean))].sort();
                select.replaceChildren(option('الكل', ''), ...options.map(v => option(audit.label(v), v)));
                select.value = selected;
            }
            const query = el('ledgerSearch').value.toLowerCase().trim();
            const filtered = all.filter(e => {
                const date = audit.date(e.timestamp);
                const day = date && kuwaitDay(date);
                return (el('ledgerView').value === 'all' || !audit.isAddition(e)) &&
                    (!query || searchable(e, audit).includes(query)) &&
                    (!el('ledgerAction').value || e.action === el('ledgerAction').value) &&
                    (!el('ledgerType').value || e.recordType === el('ledgerType').value) &&
                    (!el('ledgerTime').value || !date) &&
                    (!el('ledgerFrom').value || day && day >= el('ledgerFrom').value) &&
                    (!el('ledgerTo').value || day && day <= el('ledgerTo').value);
            });
            const pages = Math.max(1, Math.ceil(filtered.length / size));
            currentPage = Math.max(1, Math.min(currentPage, pages));
            const visible = filtered.slice((currentPage - 1) * size, currentPage * size);
            const cards = el('ledgerCards');
            cards.innerHTML = visible.map(e => renderCard(e, audit)).join('');
            if (!visible.length) cards.textContent = loader.state === 'loading' && !all.length
                ? 'جاري تحميل السجلات…' : loader.state === 'auth'
                    ? 'يلزم تسجيل الدخول لعرض السجل. ارجع إلى صفحة الدخول.'
                    : loader.state === 'error' && !all.length
                        ? 'تعذر تحميل السجلات. أعد المحاولة.' : el('ledgerView').value === 'all'
                            ? 'لا توجد نتائج في النطاق المحمّل.'
                            : 'لا توجد تغييرات مطابقة في السجلات المحمّلة. لإظهار العمليات الجديدة اختر «عرض الإضافات أيضاً».';
            // Buttons are bound to objects, not IDs interpolated into script.
            cards.querySelectorAll('.ledger-card').forEach((card, i) => {
                if (!canRestore(visible[i])) return;
                const button = document.createElement('button');
                button.type = 'button'; button.textContent = 'استعادة السجل المحذوف';
                button.onclick = () => restore(visible[i]);
                card.querySelector('.ledger-actions').appendChild(button);
            });
            el('ledgerPage').textContent = `صفحة ${currentPage} من ${pages}`;
            el('ledgerPrev').disabled = currentPage <= 1;
            el('ledgerNext').disabled = currentPage >= pages;
            const recent = loader.streams.recent, legacy = loader.streams.legacy;
            el('ledgerCount').textContent = `المحمّل: ${all.length} سجل · النتائج المطابقة في المحمّل: ${filtered.length}` +
                (recent.done && legacy.done ? ' · اكتمل مسح السجل' : ' · ليس العدد الكلي للسجل');
            el('ledgerScope').textContent = `الأحدث حسب الوقت: ${recent.batches} دفعة${recent.done ? ' (اكتمل)' : ''}؛ ` +
                `البحث في السجلات الأقدم، بما فيها التي بلا تاريخ: ${legacy.batches} دفعة${legacy.done ? ' (اكتمل)' : ''}. ` +
                'الفلاتر والأعداد تشمل المحمّل فقط. الإضافات محفوظة ويمكن إظهارها من خيار العرض؛ ظهور عملية هنا لا يعني وجود خطأ فيها. للعثور على السجلات بلا تاريخ حمّل السجلات القديمة ثم اختر «بلا تاريخ فقط». تحديد مدى تاريخي يستبعدها.';
            el('ledgerStatus').textContent = loader.state === 'error' ? 'تعذر تحميل السجلات. تحقق من الاتصال والصلاحيات ثم أعد المحاولة.' :
                loader.state === 'auth' ? 'يلزم تسجيل الدخول. افتح صفحة الدخول ثم أعد المحاولة.' :
                loader.scanning ? 'جاري البحث الشامل… يمكنك إيقافه.' :
                loader.busy ? 'جاري التحميل…' : loader.state === 'empty' ? 'لا توجد سجلات في النطاق المحمّل.' :
                'جاهز. يمكنك تحميل المزيد أو البحث الشامل.';
            el('ledgerLogin').hidden = loader.state !== 'auth';
            el('ledgerErrorDetails').hidden = loader.state !== 'error';
            el('ledgerErrorText').textContent = loader.state === 'error' ? loader.error : '';
            el('ledgerMore').disabled = loader.busy || loader.scanning || recent.done;
            el('ledgerLegacy').disabled = loader.busy || loader.scanning || legacy.done;
            el('ledgerAll').disabled = loader.busy || loader.scanning || (recent.done && legacy.done);
            el('ledgerRetry').hidden = loader.state !== 'error' && loader.state !== 'auth';
            el('ledgerCancel').hidden = !loader.scanning;
        }
        loader = createLoader({ db, auth, audit, documentId, onChange: render });
        el('ledgerMore').onclick = () => loader.page('recent');
        el('ledgerLegacy').onclick = () => loader.page('legacy');
        el('ledgerAll').onclick = () => loader.scanAll();
        el('ledgerCancel').onclick = () => loader.cancel();
        el('ledgerRetry').onclick = () => loader.retry();
        el('ledgerPrev').onclick = () => { currentPage--; render(); };
        el('ledgerNext').onclick = () => { currentPage++; render(); };
        filters.forEach(id => el(id).addEventListener('input', () => { currentPage = 1; render(); }));
        el('ledgerClear').onclick = () => { filters.forEach(id => { el(id).value = ''; }); currentPage = 1; render(); };
        render();
        loader.page('recent');
        return loader;
    }
    const api = { createLoader, renderCard, route, kuwaitDay, mount };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.HistoryLedger = api;
})(typeof window !== 'undefined' ? window : globalThis);