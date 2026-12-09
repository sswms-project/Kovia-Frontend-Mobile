const assert = require('node:assert/strict');
const { Buffer } = require('node:buffer');
const { createHash, randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');
const root = path.dirname(require.resolve('../package.json'));
class ApiError extends Error { constructor(message, statusCode) { super(message); this.statusCode = statusCode; } }
function fixture() {
  const values = new Map(); let rejectWrite = () => false;
  const secure = { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1, isAvailableAsync: async () => true,
    getItemAsync: async key => values.get(key) ?? null, deleteItemAsync: async key => { values.delete(key); },
    setItemAsync: async (key, value) => { if (rejectWrite(key, value)) throw Error('Storage unavailable'); values.set(key, value); } };
  const cache = new Map();
  function load(relative) {
    const filename = path.resolve(root, relative);
    if (cache.has(filename)) return cache.get(filename);
    const module = { exports: {} }; cache.set(filename, module.exports);
    const source = ts.transpileModule(readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const localRequire = name => {
      if (name === 'expo-secure-store') return secure;
      if (name === './secure-store') return { SecureStore: secure };
      if (name === 'expo-crypto') return { CryptoDigestAlgorithm: { SHA256: 'sha256' }, digestStringAsync: async (_, value) => createHash('sha256').update(value).digest('hex') };
      if (name === './api') return { ApiError };
      if (name.startsWith('@/')) return load('src/' + name.slice(2) + '.ts');
      if (name.startsWith('.')) return load(path.relative(root, path.resolve(path.dirname(filename), name + '.ts')));
      return require(name);
    };
    vm.runInThisContext('(function(require,module,exports){' + source + '\n})', { filename })(localRequire, module, module.exports);
    return module.exports;
  }
  return { load, values, reject: callback => { rejectWrite = callback; } };
}
const draft = (scope = 'tenant:user:warehouse:document:line') => ({ scope, version: 'AQ==', pending: false, values: { quantity: '1,5', reason: 'Hàng thử nghiệm '.repeat(80) } });

test('twelve live drafts are retained until explicit removal; pending cannot be removed for capacity', async () => {
  const f = fixture(); const { formDraftStorage: storage, DraftStorageFullError } = f.load('src/lib/form-draft-storage.ts');
  const scope = (number, owner = 'user') => JSON.stringify(['api', owner, `warehouse-${number}`, 'receipt', `document-${number}`, '']);
  for (let number = 0; number < 12; number++) await storage.write({ ...draft(scope(number)), values: { number }, pending: number === 0 }, () => {});
  await assert.rejects(storage.write(draft(scope(12)), () => {}), DraftStorageFullError);
  for (let number = 0; number < 12; number++) assert.equal((await storage.read(scope(number))).values.number, number);
  const entries = await storage.list(scope(12));
  assert.equal(entries.length, 12); assert.equal(entries.filter(entry => entry.pending).length, 1);
  assert.deepEqual(await storage.list(scope(12, 'other-user')), []);
  await assert.rejects(storage.remove(scope(0)), /đối soát/);
  await storage.remove(scope(1)); await storage.write(draft(scope(12)), () => {});
  assert.equal((await storage.read(scope(0))).pending, true);
  assert.ok(await storage.read(scope(12)));
});

test('expired ordinary drafts free capacity but expired pending markers survive', async () => {
  const f = fixture(); const storage = f.load('src/lib/form-draft-storage.ts').formDraftStorage;
  for (let number = 0; number < 12; number++) await storage.write({ ...draft(String(number)), values: {}, pending: number === 0 }, () => {});
  for (const [key, value] of f.values) if (/\.[ab]\.0$/.test(key)) f.values.set(key, value.replace(/"savedAt":\d+/, '"savedAt":1'));
  await storage.write({ ...draft('new'), values: {} }, () => {});
  assert.equal((await storage.read('0')).pending, true); assert.equal(await storage.read('1'), null);
  assert.ok(await storage.read('new'));
});

test('explicit removal invalidates already queued writes without affecting another scope', async () => {
  const f = fixture(); const storage = f.load('src/lib/form-draft-storage.ts').formDraftStorage;
  await storage.write(draft('target'), () => {}); await storage.write(draft('other'), () => {});
  const oldWrite = storage.write({ ...draft('target'), values: { reason: 'late' } }, () => {});
  const removed = storage.remove('target');
  await assert.rejects(oldWrite, /kết thúc/); await removed;
  assert.equal(await storage.read('target'), null); assert.ok(await storage.read('other'));
  await storage.write(draft('target'), () => {}); assert.equal((await storage.read('target')).schemaVersion, 1);
});

test('draft readers preserve incomplete input while submit schemas still reject it', () => {
  const f = fixture();
  const { reviewDraftSchema, reviewFormSchema } = f.load('src/features/inbound-document-import/inbound-document-import.schema.ts');
  const ocr = { header: Object.fromEntries(['documentNumber', 'inboundRequestCode', 'supplierName', 'documentDate', 'supplierDeliveryDate', 'warehouseCode', 'warehouseName'].map(key => [key, ''])),
    acknowledgeWarehouseMismatch: false, receiptCode: 'MY-CODE', lines: [{ sourceLineNumber: 1, inboundRequestItemId: '', isLotTracked: true,
      confirmedQuantity: '-', damagedQuantity: '', exceptionReason: '', lotNumber: '', manufacturedDate: '2026-', expiryDate: '' }] };
  assert.equal(reviewDraftSchema.parse(ocr).lines[0].confirmedQuantity, '-'); assert.equal(reviewFormSchema.safeParse(ocr).success, false);
  const { returnDraftSchema, returnFormSchema } = f.load('src/features/return-work/return-work.schema.ts');
  const returned = returnDraftSchema.parse({ items: [], lines: [{ itemId: randomUUID(), deliveredQuantity: null, scannedSlotCode: 'old', scannedProductCode: 'old' }] });
  assert.ok(Number.isNaN(returned.lines[0].deliveredQuantity)); assert.equal(returned.lines[0].scannedProductCode, null);
  assert.equal(returnFormSchema.safeParse(returned).success, false);
  const { transferReceiptContentSchema, transferReceiptDraftSchema } = f.load('src/features/transfer-receiving/transfer-execution.schema.ts');
  const transfer = { action: 'Receipt', counts: { row: { good: '1,', damaged: '', missing: '', reason: '' } }, scan: '', damageScan: '', productScan: '', putQuantity: '', note: '' };
  assert.equal(transferReceiptContentSchema.parse(transfer).counts.row.good, '1,');
  assert.equal(transferReceiptDraftSchema.safeParse(transfer).success, false);
});

test('10/100/500-line storage probe reports bounded acceptance without truncating', async t => {
  const f = fixture(); const storage = f.load('src/lib/form-draft-storage.ts').formDraftStorage;
  for (const count of [10, 100, 500]) {
    const value = { ...draft(`probe-${count}`), values: { lines: Array.from({ length: count }, (_, index) => ({
      sourceLineNumber: index + 1, inboundRequestItemId: randomUUID(), isLotTracked: true, confirmedQuantity: '12',
      damagedQuantity: '', exceptionReason: '', lotNumber: 'LOT-DEMO', manufacturedDate: '2026-12-', expiryDate: '',
    })) } };
    const started = performance.now(); const serialized = JSON.stringify(value);
    const serializeMs = performance.now() - started; const writing = performance.now();
    let result = 'saved';
    try { await storage.write(value, () => {}); assert.equal((await storage.read(value.scope)).values.lines.length, count); }
    catch (failure) { assert.match(failure.message, /vượt dung lượng/); assert.equal(await storage.read(value.scope), null); result = 'size-rejected'; }
    t.diagnostic(JSON.stringify({ lines: count, characters: serialized.length, serializeMs: Number(serializeMs.toFixed(3)),
      mockWriteReadMs: Number((performance.now() - writing).toFixed(3)), result, nativeSecureStoreMeasured: false }));
  }
});
test('private draft round trip, scope separation and bounded SecureStore chunks', async () => {
  const f = fixture(); const storage = f.load('src/lib/form-draft-storage.ts').formDraftStorage;
  await storage.write(draft(), () => {});
  assert.equal((await storage.read(draft().scope)).values.reason, draft().values.reason);
  assert.equal(await storage.read('another-tenant:user:warehouse:document:line'), null);
  for (const value of f.values.values()) assert.ok(Buffer.byteLength(value, 'utf8') <= 2048);
});
test('interrupted write preserves previous committed bank', async () => {
  const f = fixture(); const storage = f.load('src/lib/form-draft-storage.ts').formDraftStorage;
  await storage.write(draft(), () => {});
  f.reject(key => key.endsWith('.b.1'));
  await assert.rejects(storage.write({ ...draft(), values: { reason: 'New '.repeat(200) } }, () => {}));
  assert.equal((await storage.read(draft().scope)).values.reason, draft().values.reason);
});
test('oversized draft rejects rather than truncating and losing data', async () => {
  const f = fixture(); const storage = f.load('src/lib/form-draft-storage.ts').formDraftStorage;
  await assert.rejects(storage.write({ ...draft(), values: { reason: 'x'.repeat(22000) } }, () => {}));
  assert.equal(await storage.read(draft().scope), null);
});
test('pending marker survives restart read and expiry rejects stale draft', async () => {
  const f = fixture(); const storage = f.load('src/lib/form-draft-storage.ts').formDraftStorage;
  await storage.write({ ...draft(), pending: true }, () => {});
  assert.equal((await storage.read(draft().scope)).pending, true);
  for (const [key, value] of f.values) if (/\.[ab]\.0$/.test(key)) f.values.set(key, value.replace(/"savedAt":\d+/, '"savedAt":1'));
  // savedAt is stored at the end, so use a small complete payload for the expiry check.
  await storage.write({ ...draft('small'), values: {} }, () => {});
  for (const [key, value] of f.values) if (/\.[ab]\.0$/.test(key) && value.includes('"scope":"small"')) f.values.set(key, value.replace(/"savedAt":\d+/, '"savedAt":1'));
  assert.equal(await storage.read('small'), null);
});
test('logout invalidates queued writes and removes all indexed chunks', async () => {
  const f = fixture(); const storage = f.load('src/lib/form-draft-storage.ts').formDraftStorage;
  await storage.write(draft(), () => {});
  const write = storage.write(draft('other'), () => {}); const cleared = storage.clear();
  await assert.rejects(write); await cleared; assert.equal(f.values.size, 0);
});
test('scope guard checked during writes, no committed partial result', async () => {
  const f = fixture(); const storage = f.load('src/lib/form-draft-storage.ts').formDraftStorage;
  let checks = 0;
  await assert.rejects(storage.write(draft(), () => { if (++checks > 3) throw Error('Scope revoked'); }));
  assert.equal(await storage.read(draft().scope), null);
});
test('old document search continues beyond the first 20 pages', async () => {
  const f = fixture(); const { findPagedRecord } = f.load('src/lib/paged-record-search.ts');
  const cursor = { page: 1 }; const requested = [];
  const load = async page => { requested.push(page); return { items: [{ id: page }], pageNumber: page, pageSize: 1, totalCount: 24 }; };
  await assert.rejects(findPagedRecord(load, item => item.id === 23, cursor), error => error.statusCode === 422);
  assert.equal(cursor.page, 21);
  assert.equal((await findPagedRecord(load, item => item.id === 23, cursor)).id, 23);
  assert.deepEqual(requested.slice(20), [21, 22, 23]); assert.equal(cursor.page, 1);
});
test('old document lookup distinguishes complete absence, malformed feed and cancellation', async () => {
  const { load } = fixture(); const { findPagedRecord } = load('src/lib/paged-record-search.ts');
  assert.equal(await findPagedRecord(async () => ({ items: [], pageNumber: 1, pageSize: 20, totalCount: 0 }), () => false), null);
  await assert.rejects(findPagedRecord(async () => ({ items: [], pageNumber: 2, pageSize: 20, totalCount: 2 }), () => false));
  const controller = new AbortController(); controller.abort();
  await assert.rejects(findPagedRecord(async () => { throw Error('must not fetch'); }, () => false, undefined, controller.signal), /Đã dừng/);
});
test('return schema matches current DTO and rejects missing approved placement fields', () => {
  const { load } = fixture(); const { goodsReturnSchema } = load('src/features/goods-returns/goods-returns.schema.ts');
  const item = { id: randomUUID(), productId: randomUUID(), stockIssuePickDetailId: randomUUID(), productName: 'QA', sku: 'QA', quantity: 1, condition: 'Good', restockSlotId: randomUUID(), lotId: null, lotNumber: null };
  const value = { id: randomUUID(), goodsReturnRequestCode: 'QA', stockIssueRequestId: randomUUID(), stockIssueRequestCode: 'ISSUE-QA', reason: 'Test', status: 'Approved', createdAt: new Date().toISOString(), createdBy: randomUUID(), approvedBy: randomUUID(), approvedAt: null, rejectionReason: null, items: [item] };
  assert.ok(goodsReturnSchema.safeParse(value).success);
  assert.equal(goodsReturnSchema.safeParse({ ...value, items: [{ ...item, quantity: -1 }] }).success, false);
  assert.equal(goodsReturnSchema.safeParse({ ...value, stockIssueRequestId: '' }).success, false);
});

test('resolving a pending command preserves editable content instead of deleting the saved form', async () => {
  const f=fixture();const storage=f.load('src/lib/form-draft-storage.ts').formDraftStorage;
  const scope=JSON.stringify(['api','user','warehouse','receipt','document','new']);
  const operation={operation:'CreateReceipt',commandId:'cmd',fingerprint:'hash',documentId:'document',expectedVersion:'AQ=='};
  await storage.write({...draft(scope),pending:true,operation,values:{receiptCode:'MY-CODE',lines:[{receivedQty:3,exceptionReason:'Giao thiếu'}]}},()=>{});
  await storage.resolvePending(scope,operation,()=>{});
  const restored=await storage.read(scope);
  assert.equal(restored.pending,false);assert.equal(restored.operation,undefined);
  assert.equal(restored.values.receiptCode,'MY-CODE');assert.equal(restored.values.lines[0].receivedQty,3);
  assert.equal((await storage.pending(scope)).length,0);
});
