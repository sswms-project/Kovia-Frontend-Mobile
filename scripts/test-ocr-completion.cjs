const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function fixture(shared = []) {
  const slots = []; let cursor = 0; let effects = []; let valid = true;
  const calls = []; const remembered = []; const attached = []; const auth = { loginSessionId: 'session-1' };
  const useAuth = selector => selector(auth); useAuth.getState = () => auth;
  let draftCreated = false;
  const document = () => ({ inboundRequestId: 'request-1', status: 'ReadyForDraft',
    goodsReceiptId: draftCreated ? 'receipt-1' : null, review: { inboundRequestId: 'request-1', canCreateDraft: true, blockingErrors: [] } });
  const saved = { id: 'receipt-1', status: 'Draft', version: 'AAAA', items: [{ receivedQuantity: 2, rejectedQuantity: 0 }] };
  const imported = {
    async get() { calls.push('get-import'); return document(); },
    async review() { calls.push('review'); },
    async createDraftReceipt() { calls.push('create'); draftCreated = true; return 'receipt-1'; },
  };
  const receiving = {
    async receipt() { calls.push('get-receipt'); return saved; },
    async actions() { calls.push('actions'); return { currentVersion: saved.version, allowedActions: ['Submit'] }; },
    async submit(id, body, guard) { guard(); calls.push(['submit', id, body]); saved.status = 'PendingApproval'; },
    async resolvePending(body, guard) { guard(); calls.push(['resolve', body]); return 'receipt-1'; },
  };
  const storage = {
    async pending() { return [...shared]; },
    async write(value, guard) { guard(); calls.push('persist'); shared.push(value); },
    async resolvePending(scope, operation, guard) {
      guard(); calls.push('clear-pending');
      const index = shared.findIndex(value => value.scope === scope && value.operation.commandId === operation.commandId);
      if (index >= 0) shared.splice(index, 1);
    },
  };
  const context = { scope: { identity: 'identity-1', warehouseId: 'warehouse-1' }, documentId: 'request-1', userId: 'staff-1',
    assertCurrent() { if (!valid) throw new Error('Changed context'); },
    async refreshWarehouse() { calls.push('refresh'); } };
  const ocr = { key: 'context-1', importId: 'import-1', focused: true,
    capture() { context.assertCurrent(); return () => context.assertCurrent(); },
    rememberReceipt(id) { if (valid) remembered.push(id); }, rememberReview() {} };
  const modules = {
    react: {
      useState(initial) { const index = cursor++; if (!(index in slots)) slots[index] = initial;
        return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }]; },
      useRef(initial) { return slots[cursor++] ??= { current: initial }; },
      useEffect(effect, deps) { const index = cursor++;
        if (!slots[index] || deps.some((value, position) => value !== slots[index].deps[position]))
          effects.push(() => { slots[index]?.cleanup?.(); slots[index] = { deps, cleanup: effect() }; }); },
    },
    'expo-crypto': { randomUUID: () => `command-${calls.length}`, CryptoDigestAlgorithm: { SHA256: 'sha256' }, digestStringAsync: async (_, value) => value },
    '@/config/permission-codes': { P: { GOODS_RECEIPTS_SUBMIT: 'submit' } },
    '@/features/auth/auth.store': { useAuth },
    '@/features/receiving/receiving.api': { receivingApi: receiving },
    '@/lib/api': { API_BASE_URL: 'test' },
    '@/lib/api-error': { getApiErrorMessage: error => error.message },
    '@/lib/form-draft-storage': { formDraftStorage: storage },
    '@/lib/logger': { logger: { warn() {} } },
    '@/hooks/use-screen-exit': { useExitProtection() {} },
    '../inbound-document-import.api': { inboundDocumentImportApi: imported },
  };
  const filename = path.join(__dirname, '../src/features/inbound-document-import/hooks/use-complete-ocr-receipt.ts');
  modules.react.useLayoutEffect = modules.react.useEffect;
  const output = ts.transpileModule(readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const module = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${output}\n})`, { filename })(name => {
    assert.ok(name in modules, `unexpected import ${name}`); return modules[name];
  }, module, module.exports);
  const render = () => { cursor = 0; effects = []; const result = module.exports.useCompleteOcrReceipt(context, ocr, ids => attached.push(...ids));
    effects.forEach(effect => effect()); return result; };
  return { render, calls, saved, imported, receiving, shared, remembered, context, ocr, storage, attached,
    createExisting() { draftCreated = true; }, invalidate() { valid = false; }, auth };
}
const input = { form: { lines: [{ confirmedQuantity: '2', damagedQuantity: '0' }] }, receiptCode: 'PNH000001',
  submit: false, receivingSlotId: 'staging-1', refusedGoodsHandedBack: false, refusalEvidenceIds: [] };
async function ready(fixture) { fixture.render(); await new Promise(resolve => setImmediate(resolve)); return fixture.render(); }

test('one tap saves review, verifies fresh server result and creates exactly one draft without submit', async () => {
  const fixtureValue = fixture(); const state = await ready(fixtureValue);
  await state.complete(input);
  assert.deepEqual(fixtureValue.calls, ['get-import', 'review', 'get-import', 'create', 'refresh']);
  assert.deepEqual(fixtureValue.remembered, ['receipt-1']);
  assert.equal(fixtureValue.render().done, true);
});

test('one tap submit persists original command before sending, then clears it after success', async () => {
  const f = fixture(); await (await ready(f)).complete({ ...input, submit: true });
  const submit = f.calls.find(call => Array.isArray(call) && call[0] === 'submit');
  assert.equal(submit[1], 'receipt-1'); assert.equal(submit[2].receivingSlotId, 'staging-1');
  assert.ok(f.calls.indexOf('persist') < f.calls.indexOf(submit));
  assert.equal(f.shared.length, 0); assert.equal(f.render().done, true);
});

test('failed verification GET after saved review cannot create a draft', async () => {
  const f = fixture(); let reads = 0;
  f.imported.get = async () => { if (++reads === 2) throw new Error('GET unavailable');
    return { review: { inboundRequestId: 'request-1' }, goodsReceiptId: null }; };
  await (await ready(f)).complete(input);
  assert.ok(f.calls.includes('review')); assert.ok(!f.calls.includes('create'));
  assert.equal(f.render().done, false); assert.match(f.render().error, /GET unavailable/);
});

test('a draft from an earlier timed-out creation is reused without re-reviewing or recreating it', async () => {
  const f = fixture(); f.createExisting();
  await (await ready(f)).complete({ ...input, submit: true });
  assert.ok(!f.calls.includes('review')); assert.ok(!f.calls.includes('create'));
  assert.equal(f.calls.filter(call => Array.isArray(call) && call[0] === 'submit').length, 1);
});

test('submit timeout survives remount and blocks another POST until reconciliation', async () => {
  const f = fixture(); f.receiving.submit = async () => { throw new Error('timeout'); };
  await (await ready(f)).complete({ ...input, submit: true });
  assert.equal(f.render().pending, true); assert.equal(f.shared.length, 1);
  const commandId = f.shared[0].operation.commandId;
  await f.render().complete({ ...input, submit: true });
  assert.equal(f.shared[0].operation.commandId, commandId);
  const resumed = fixture(f.shared); const pending = await ready(resumed);
  assert.equal(pending.pending, true);
  resumed.saved.status = 'PendingApproval';
  await pending.reconcile();
  assert.equal(resumed.render().done, true); assert.equal(resumed.shared.length, 0);
  assert.equal(resumed.calls.find(call => Array.isArray(call) && call[0] === 'resolve')[1].commandId, commandId);
});

test('cancelled unresolved command keeps the same draft and retries using fresh version', async () => {
  const f = fixture(); f.receiving.submit = async () => { throw new Error('timeout'); };
  await (await ready(f)).complete({ ...input, submit: true });
  const firstCommand = f.shared[0].operation.commandId;
  f.saved.version = 'BBBB'; await f.render().reconcile();
  assert.equal(f.render().pending, false); assert.equal(f.render().done, false);
  f.receiving.submit = async (id, body) => { f.calls.push(['retry-submit', id, body]); };
  await f.render().complete({ ...input, submit: true });
  const retry = f.calls.find(call => Array.isArray(call) && call[0] === 'retry-submit');
  assert.equal(retry[1], 'receipt-1'); assert.equal(retry[2].expectedVersion, 'BBBB');
  assert.notEqual(retry[2].commandId, firstCommand);
  assert.equal(f.calls.filter(call => call === 'create').length, 1);
});

test('refused goods need confirmation and evidence before creating or sending', async () => {
  const f = fixture(); await (await ready(f)).complete({ ...input, submit: true,
    form: { lines: [{ confirmedQuantity: '2', damagedQuantity: '1' }] } });
  assert.deepEqual(f.calls, []); assert.match(f.render().error, /bằng chứng/);
});

test('all refused goods submit with null staging location and original refusal evidence', async () => {
  const f = fixture(); f.saved.items = [{ receivedQuantity: 0, rejectedQuantity: 2 }];
  await (await ready(f)).complete({ ...input, submit: true, receivingSlotId: null,
    form: { lines: [{ confirmedQuantity: '2', damagedQuantity: '2' }] }, refusedGoodsHandedBack: true, refusalEvidenceIds: ['evidence-1'] });
  const body = f.calls.find(call => Array.isArray(call) && call[0] === 'submit')[2];
  assert.equal(body.receivingSlotId, null); assert.equal(body.refusedGoodsHandedBack, true);
  assert.deepEqual(body.refusalEvidenceIds, ['evidence-1']);
});

test('changed context after draft POST cannot populate another context or continue submitting', async () => {
  const f = fixture(); f.imported.createDraftReceipt = async () => {
    f.invalidate(); return 'receipt-1';
  };
  await (await ready(f)).complete({ ...input, submit: true });
  assert.ok(!f.calls.some(call => Array.isArray(call) && call[0] === 'submit'));
  assert.equal(f.render().done, false);
  assert.deepEqual(f.remembered, []);
});

test('double tap while draft POST is in flight sends one creation', async () => {
  const f = fixture(); let release;
  f.imported.createDraftReceipt = async () => { f.calls.push('create'); return new Promise(resolve => { release = resolve; }); };
  const state = await ready(f); const first = state.complete(input);
  await new Promise(resolve => setImmediate(resolve));
  await state.complete(input); release('receipt-1'); await first;
  assert.equal(f.calls.filter(call => call === 'create').length, 1);
});

test('server denies Submit or changes version: keep draft, never submit with stale permissions', async () => {
  const f = fixture(); f.receiving.actions = async () => ({ currentVersion: 'different', allowedActions: [] });
  await (await ready(f)).complete({ ...input, submit: true });
  assert.equal(f.render().receiptId, 'receipt-1'); assert.equal(f.shared.length, 0);
  assert.ok(!f.calls.some(call => Array.isArray(call) && call[0] === 'submit'));
});

test('creation timeout locks editing until checking the same import recovers the committed receipt', async () => {
  const f = fixture(); f.imported.createDraftReceipt = async () => { f.createExisting(); throw new Error('timeout'); };
  await (await ready(f)).complete(input);
  assert.equal(f.render().creationUncertain, true); assert.equal(f.render().done, false);
  await f.render().complete(input);
  assert.equal(f.render().creationUncertain, false); assert.equal(f.render().receiptId, 'receipt-1');
  assert.equal(f.calls.filter(call => call === 'review').length, 1);
});

test('fresh server blocking errors remain visible and prevent creating or submitting', async () => {
  const f = fixture(); let reads = 0;
  f.imported.get = async () => ({ review: { inboundRequestId: 'request-1', canCreateDraft: ++reads < 2,
    blockingErrors: ['Dòng 2 chưa khớp sản phẩm.'] }, status: 'ReadyForDraft', goodsReceiptId: null });
  await (await ready(f)).complete(input);
  assert.match(f.render().error, /Dòng 2/); assert.ok(!f.calls.includes('create'));
});

test('pending command from another import is not cleared or attached to the current import', async () => {
  const f = fixture(); f.receiving.submit = async () => { throw new Error('timeout'); };
  await (await ready(f)).complete({ ...input, submit: true });
  const original = f.shared[0].operation.commandId;
  f.ocr.importId = 'another-import';
  await (await ready(f)).reconcile();
  assert.equal(f.shared.length, 1); assert.equal(f.shared[0].operation.commandId, original);
  assert.ok(!f.calls.some(call => Array.isArray(call) && call[0] === 'resolve'));
});


for (const status of ['Approved', 'Completed', 'Cancelled', 'InspectionCorrectionRequired']) {
 test(`OCR reconciliation opens ${status} without a replacement submit`, async () => {
 const f = fixture(); f.receiving.submit = async () => { throw new Error('timeout'); };
 await (await ready(f)).complete({ ...input, submit: true }); f.saved.status = status;
 await f.render().reconcile(); assert.equal(f.render().done, true); assert.equal(f.shared.length, 0);
 });
}
test('OCR resolver returning another receipt keeps pending marker', async () => {
 const f = fixture(); f.receiving.submit = async () => { throw new Error('timeout'); };
 await (await ready(f)).complete({ ...input, submit: true });
 f.receiving.resolvePending = async () => 'other-receipt'; await f.render().reconcile();
 assert.equal(f.shared.length, 1); assert.equal(f.render().pending, true);
});


for (const failure of ['null-result', 'read-failed', 'unknown-status', 'storage-failed', 'different-id']) {
 test(`OCR reconciliation retains original marker after ${failure}`, async () => {
  const f = fixture(); f.receiving.submit = async () => { throw new Error('timeout'); };
  await (await ready(f)).complete({ ...input, submit: true });
  const original = structuredClone(f.shared[0]);
  if (failure === 'null-result') f.receiving.resolvePending = async () => null;
  if (failure === 'read-failed') f.receiving.receipt = async () => { throw new Error('offline'); };
  if (failure === 'unknown-status') f.saved.status = 'Unexpected';
  if (failure === 'storage-failed') f.storage.resolvePending = async () => { throw new Error('storage failed'); };
  if (failure === 'different-id') f.saved.id = 'another-receipt';
  await f.render().reconcile();
  assert.deepEqual(f.shared, [original]); assert.equal(f.render().pending, true); assert.equal(f.render().done, false);
 });
}
test('OCR resolved Draft stays editable without claiming the old command submitted successfully', async () => {
 const f = fixture(); f.receiving.submit = async () => { throw new Error('timeout'); };
 await (await ready(f)).complete({ ...input, submit: true }); await f.render().reconcile();
 assert.equal(f.shared.length, 0); assert.equal(f.render().done, false); assert.equal(f.render().receiptId, 'receipt-1');
});
test('OCR new login while resolving cannot clear a previous session marker', async () => {
 const f = fixture(); f.receiving.submit = async () => { throw new Error('timeout'); };
 await (await ready(f)).complete({ ...input, submit: true });
 f.receiving.resolvePending = async () => { f.auth.loginSessionId = 'session-2'; return 'receipt-1'; };
 await f.render().reconcile(); assert.equal(f.shared.length, 1);
});


test('successful OCR submit marks the exact refusal photos attached before leaving', async () => {
 const f = fixture(); f.saved.items = [{ receivedQuantity: 1, rejectedQuantity: 1 }];
 await (await ready(f)).complete({ ...input, submit: true, refusedGoodsHandedBack: true, refusalEvidenceIds: ['photo-1'],
 form: { lines: [{ confirmedQuantity: '2', damagedQuantity: '1' }] } });
 assert.deepEqual(f.attached, ['photo-1']); assert.equal(f.render().done, true);
});
test('reconciliation attaches only photos confirmed on fresh server receipt', async () => {
 const f = fixture(); f.receiving.submit = async () => { throw new Error('timeout'); };
 await (await ready(f)).complete({ ...input, submit: true });
 f.saved.status = 'Approved'; f.saved.refusalEvidence = [{ id: 'server-photo' }];
 await f.render().reconcile(); assert.deepEqual(f.attached, ['server-photo']);
});

 test('photos omitted from Submit remain unattached when refusal is removed', async () => {
 const f = fixture();
 await (await ready(f)).complete({ ...input, submit: true, refusalEvidenceIds: ['unused-photo'] });
 const body = f.calls.find(call => Array.isArray(call) && call[0] === 'submit')[2];
 assert.equal(body.refusalEvidenceIds, undefined);
 assert.deepEqual(f.attached, []); assert.equal(f.render().done, true);
});
