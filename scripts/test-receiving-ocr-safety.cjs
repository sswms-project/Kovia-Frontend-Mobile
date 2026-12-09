const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { QueryClient } = require('@tanstack/react-query');

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
function fixture() {
  const slots = [];
  let cursor = 0;
  let effects = [];
  let mounted = true;
  let focused = true;
  let exitGeneration = 0;
  const mutations = [];
  const session = { loginSessionId: 'session-1' };
  const auth = selector => selector(session);
  auth.getState = () => session;
  const picker = deferred();
  const token = deferred();
  const response = deferred();
  const sent = [];
  const remembered = [];
  const query = { refetch: async () => ({ isSuccess: true, isFetching: false, data: { id: 'import-1' } }) };
  const client = new QueryClient();
  const context = { client, contextKey: 'warehouse-1:request-1', documentId: 'request-1', prefix: ['warehouse-1'],
    scope: { warehouseId: 'warehouse-1' }, task: { data: { activeDocumentImportId: 'import-1' } },
    assertCurrent() {}, permission: () => true, rememberReceipt: id => remembered.push(id), refresh: async () => undefined };
  client.setQueryData(['warehouse-1', 'task', 'request-1'], context.task.data);
  const modules = {
    react: {
      useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], value => { slots[i] = value; }]; },
      useRef(initial) { const i = cursor++; return slots[i] ??= { current: initial }; },
      useLayoutEffect(effect, deps) {
        const i = cursor++;
        if (!slots[i] || deps.some((v, j) => slots[i].deps[j] !== v)) effects.push(() => {
          slots[i]?.cleanup?.(); slots[i] = { deps, cleanup: effect() };
        });
      },
    },
    '@tanstack/react-query': { useQuery: () => query, useMutation: options => {
      const mutation = { ...options, isPending: false, reset() {}, mutateAsync: options.mutationFn };
      mutations.push(mutation); return mutation;
    } },
    'expo-image-picker': { launchImageLibraryAsync: () => picker.promise },
    'sonner-native': { toast: { error() {}, warning() {}, success() {} } },
    '@/config/permission-codes': { P: { GOODS_RECEIPTS_CREATE: 'create' } },
    '@/features/auth/auth.store': { useAuth: auth },
    '@/features/receiving/receiving.api': { receivingApi: { nextCode: async () => 'PNH000001' } },
    'expo-router/react-navigation': { useIsFocused: () => focused },
    '@/hooks/use-screen-exit': { useScreenExit: () => ({ capture: () => { const generation = exitGeneration; return () => mounted && generation === exitGeneration; } }) },
    '@/lib/logger': { logger: { warn() {} } },
    '@/lib/api-error': { getApiErrorMessage: error => error.message },
    '../inbound-document-import.api': { inboundDocumentImportApi: {
      async start(input, guard) { await token.promise; guard(); sent.push(input); return response.promise; },
      async review(id, request, form, guard) { await token.promise; guard(); sent.push({ id, request, form }); return response.promise; },
      async createDraftReceipt(id, guard) { await token.promise; guard(); sent.push(id); return response.promise; },
    } },
  };
  const filename = path.join(__dirname, '../src/features/inbound-document-import/hooks/use-inbound-document-import.ts');
  const output = ts.transpileModule(readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const module = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${output}\n})`, { filename })(name => {
    assert.ok(name in modules, `unexpected import ${name}`); return modules[name];
  }, module, module.exports);
  const render = () => { cursor = 0; effects = []; mutations.length = 0;
    const result = module.exports.useInboundDocumentImport(context); effects.forEach(effect => effect()); return result; };
  return { render, context, query, session, picker, token, response, sent, remembered,
    focus() { focused = true; return render(); },
    remount() { slots.length = 0; mounted = true; focused = true; context.task.data = client.getQueryData(['warehouse-1', 'task', 'request-1']); return render(); },
    blockedBack() { exitGeneration++; },
    blur() { focused = false; render(); },
    unmount() { mounted = false; for (const slot of slots) slot?.cleanup?.(); } };
}

for (const operation of ['review', 'draft']) {
  test(`OCR ${operation} guard stops dispatch after session changes while reading token`, async () => {
    const f = fixture(); const state = f.render();
    const pending = state[operation].mutationFn({ lines: [] });
    f.session.loginSessionId = 'session-2'; f.token.resolve();
    await assert.rejects(pending, /thay đổi/); assert.deepEqual(f.sent, []);
  });
}

test('OCR picker double tap and context replacement never upload the old document', async () => {
  const f = fixture(); const state = f.render();
  const pending = state.choose('library'); await state.choose('library');
  f.context.contextKey = 'warehouse-2:request-2'; f.render();
  f.picker.resolve({ canceled: false, assets: [{ uri: 'photo', mimeType: 'image/jpeg', fileSize: 100 }] });
  await pending; assert.deepEqual(f.sent, []);
});

test('committed draft after unmount stays successful and records recovery without updating the old screen', async () => {
  const f = fixture(); const state = f.render(); f.token.resolve();
  const pending = state.draft.mutationFn(); await Promise.resolve();
  assert.equal(f.sent.length, 1); f.unmount(); f.response.resolve('receipt-1');
  assert.equal(await pending, 'receipt-1'); assert.deepEqual(f.remembered, []);
  assert.equal(f.context.client.getQueryData(['warehouse-1', 'task', 'request-1']).activeGoodsReceiptId, 'receipt-1');
});

test('OCR current draft remembers exactly the server result', async () => {
  const f = fixture(); const state = f.render(); f.token.resolve(); f.response.resolve('receipt-1');
  assert.equal(await state.draft.mutationFn(), 'receipt-1');
  assert.deepEqual(f.remembered, ['receipt-1']); assert.deepEqual(f.sent, ['import-1']);
});

test('a blocked Back attempt does not discard a successful OCR upload', async () => {
  const f = fixture(); const pending = f.render().choose('library');
  f.picker.resolve({ canceled: false, assets: [{ uri: 'photo', mimeType: 'image/jpeg', fileSize: 100 }] });
  f.token.resolve(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.sent.length, 1); f.blockedBack(); f.response.resolve('new-import');
  await pending; assert.equal(f.render().importId, 'new-import');
});

test('blur preserves a successful draft but never navigates until refocused', async () => {
  const f = fixture(); const state = f.render(); f.token.resolve();
  const pending = state.draft.mutationFn(); await Promise.resolve(); f.blur(); f.response.resolve('receipt-1');
  assert.equal(await pending, 'receipt-1'); assert.deepEqual(f.remembered, ['receipt-1']);
  assert.equal(f.render().goodsReceiptId, null);
  assert.equal(f.focus().goodsReceiptId, 'receipt-1');
});

test('resumed import stays pinned when another upload changes the task; a new context resets it', () => {
  const f = fixture(); f.render();
  f.context.task.data.activeDocumentImportId = 'another-import';
  assert.equal(f.render().importId, 'import-1');
  f.context.contextKey = 'warehouse-2:request-2';
  assert.equal(f.render().importId, 'another-import');
});

test('committed draft result survives refresh failure and cannot leak into another context', async () => {
  const f = fixture(); const state = f.render(); f.token.resolve(); f.response.resolve('receipt-1');
  f.context.refresh = async () => { throw new Error('read unavailable'); };
  assert.equal(await state.draft.mutationFn(), 'receipt-1');
  assert.equal(f.render().goodsReceiptId, 'receipt-1');
  f.context.contextKey = 'other-context';
  assert.equal(f.render().goodsReceiptId, null);
});

test('OCR dirty review survives refetch, registers discard and confirms file replacement; remaining uses base unit', async t => {
  let protection;
  const navigations = [];
  let replacements = 0;
  let confirmations = 0;
  const alerts = [];
  let resets = 0;
  const refs = [];
  let cursor = 0;
  let effects = [];
  let selectedItemId = 'line-1';
  const completions = [];
  let receiptCode;
  let resetHeader;
  const form = { control: {}, formState: { errors: {}, isDirty: true }, reset(values) { resets++; resetHeader = values.header; receiptCode = values.receiptCode; },
    setValue(name, value) { if (name === 'receiptCode') receiptCode = value; },
    handleSubmit: callback => () => callback({ lines: [{ confirmedQuantity: '2', damagedQuantity: '0' }] }) };
  const item = { status: 'ReadyForDraft', review: { lines: [{ sourceLineNumber: 1, inboundRequestItemId: 'line-1',
    extractedSku: 'BH-002', extractedProductName: 'Kính bo h trong sut', documentQuantity: 2, remainingQuantity: 0 }],
    warehouseName: 'Đà Nẵng', hasWarehouseMismatch: false,
    extraction: { warehouseName: { value: 'Đà Nắng', source: 'AiExtracted' } }, canCreateDraft: true } };
  const context = { canView: true, receipt: {}, permission: () => true, task: { data: { lines: [
    { inboundRequestItemId: 'line-1', productSKU: 'BH-002', productName: 'Kính bảo hộ trong suốt',
      orderedQuantity: 2, receivedQuantity: 0, remainingQuantity: 2, baseUnitName: 'Cái', enteredUnitName: 'Thùng' },
    { inboundRequestItemId: 'line-2', productSKU: 'BH-003', productName: 'Mũ bảo hộ công trình',
      orderedQuantity: 3, receivedQuantity: 0, remainingQuantity: 3, baseUnitName: 'Cái' },
  ] } } };
  const ocr = { focused: true, key: 'context-1', importId: 'import-1', documentImport: { data: item },
    upload: {}, review: {}, draft: {}, codeSuggestion: { data: 'PNH000001' }, capture: () => () => {}, reset() { replacements++; } };
  const completion = { checking: false, pending: false, busy: false, done: false, complete: async value => { completions.push(value); } };
  const jsx = (type, props) => ({ type, props });
  let exit = { async request(action) { confirmations++; form.reset({ header: {} }); action(); } };
  const modules = {
    react: { memo: component => component, useCallback: callback => callback, useMemo: callback => callback(),
      useRef: value => refs[cursor++] ??= { current: value }, useEffect: (effect, deps) => {
        const i = cursor++; const previous = refs[i];
        if (!previous || !deps || deps.some((value, index) => value !== previous.deps?.[index]))
          effects.push(() => { previous?.cleanup?.(); refs[i] = { deps, cleanup: effect() }; });
      },
      useState: value => { const i = cursor++; if (!(i in refs)) refs[i] = value; return [refs[i], next => { refs[i] = typeof next === 'function' ? next(refs[i]) : next; }]; } },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-hook-form': { useForm: () => form, useFieldArray: () => ({ fields: [] }),
      useWatch: ({ name }) => name === 'header' ? {} : name === 'lines' ? [{ inboundRequestItemId: selectedItemId }] : name === 'receiptCode' ? receiptCode : name === 'receivingSlotId' ? undefined : false },
    '@hookform/resolvers/zod': { zodResolver() {} },
    'expo-router': { router: { replace(route) { navigations.push(route); } } },
    'lucide-react-native': {},
    'react-native': { Alert: { alert: (...args) => alerts.push(args) }, FlatList: 'FlatList', View: 'View', Text: 'Text', StyleSheet: { create: value => value } },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    '@/components/ui/alert-banner': { AlertBanner: 'AlertBanner' },
    '@/components/ui/button': { Button: 'Button' },
    '@/components/form-draft-status': { FormDraftStatus: 'FormDraftStatus' },
    '@/hooks/use-form-draft': { useFormDraft: () => ({ scope: 'scope', recovery: { status: 'ready' } }) },
    '@/lib/form-draft-storage': { formDraftStorage: { remove: async () => {} } },
    '@/lib/logger': { logger: { warn() {} } },
    '@/config/permission-codes': { P: {} },
    '@/features/receiving/hooks/use-receiving-locations': { useReceivingLocations: () => ({ query: {} }) },
    '@/features/receiving/hooks/use-refusal-evidence': { useRefusalEvidence: () => ({ files: [] }) },
    '@/features/receiving/components/receipt-workspace/location-picker': { LocationPicker: 'LocationPicker' },
    '@/features/receiving/components/receipt-workspace/refusal-evidence-panel': { RefusalEvidencePanel: 'RefusalEvidencePanel' },
    '@/features/receiving/receiving': { receivingStagingLabel: value => value },
    '@/components/ui/selection-field': {}, '@/components/ui/status-pill': {}, '@/components/ui/text-field': { TextField: 'TextField' },
    '@/features/receiving/receiving.schema': { createReceiptFormSchema: { shape: { receiptCode: require('zod').z.string().trim().min(1).max(100).transform(value => value.toUpperCase()) } } },
    '@/constants/theme': { FontFamily: {}, Radius: {} },
    '@/features/receiving/hooks/use-receipt-context': { useReceiptContext: () => context },
    '@/hooks/use-screen-exit': { useScreenExit: () => exit, useScreenSubtitle() {}, useExitProtection: read => { protection = read; } },
    '@/hooks/use-theme': { useTheme: () => ({}) },
    '@/lib/number-format': { formatQuantity: String }, '@/lib/api-error': {},
    '../components/document-import-panels': { HEADER_KEYS: [], HEADER_ROWS: {} },
    '../components/review-line-card': { ReviewLineCard: 'ReviewLineCard' },
    '../hooks/use-inbound-document-import': { useInboundDocumentImport: () => ocr },
    '../hooks/use-complete-ocr-receipt': { useCompleteOcrReceipt: () => completion },
    '../inbound-document-import.schema': {},
  };
  const load = file => {
    const filename = path.join(__dirname, '../src/features/inbound-document-import', file);
    const output = ts.transpileModule(readFileSync(filename, 'utf8'), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    const module = { exports: {} };
    vm.runInThisContext(`(function(require,module,exports){${output}\n})`, { filename })(name => {
      assert.ok(name in modules, `unexpected import ${name}`); return modules[name];
    }, module, module.exports);
    return module.exports;
  };
  const { InboundDocumentImportScreen } = load('screens/inbound-document-import-screen.tsx');
  const { ReviewLineCard } = load('components/review-line-card.tsx');
  const render = () => { cursor = 0; effects = [];
    const result = InboundDocumentImportScreen({ documentId: 'request-1' });
    effects.forEach(effect => effect()); return result;
  };
  const tree = render();
  assert.equal(protection().busy, undefined); assert.equal(resets, 0);
  ocr.documentImport.data = { ...item }; render();
  assert.equal(resets, 0, 'background refresh must not discard edited values');
  const list = tree.props.children;
  const rendered = list.props.renderItem({ item: { id: 'line' }, index: 0 });
  assert.equal(rendered.props.options[0].description, 'Còn 2 Cái');
  const collect = node => Array.isArray(node) ? node.flatMap(collect) : [node, ...(
    node?.props?.children === undefined ? [] : collect(node.props.children))];
  const codeInput = () => collect(render().props.children.props.ListFooterComponent).find(node => node?.props?.label === 'Mã phiếu nhận');
  assert.equal(codeInput().props.value, 'PNH000001');
  codeInput().props.onChangeText('ABC000015');
  ocr.codeSuggestion.data = 'PNH000099';
  assert.equal(codeInput().props.value, 'ABC000015', 'a background suggestion cannot replace the staff-entered receipt code');
  const footerNodes = () => collect(render().props.children.props.ListFooterComponent);
  footerNodes().find(node => node?.props?.label === 'Lưu và tạo nháp').props.onPress();
  footerNodes().find(node => node?.props?.label === 'Lưu và gửi duyệt').props.onPress();
  assert.deepEqual(completions.map(value => [value.submit, value.receiptCode]), [[false, 'ABC000015'], [true, 'ABC000015']]);
  completion.busy = true; assert.equal(codeInput().props.editable, false); completion.busy = false;
  context.permission = () => false;
  assert.ok(!footerNodes().some(node => node?.props?.label === 'Lưu và gửi duyệt'));
  context.permission = () => true;
  const card = collect(ReviewLineCard(rendered.props));
  assert.ok(card.includes('Kính bảo hộ trong suốt'));
  assert.ok(card.includes('Kính bo h trong sut'));
  const remaining = card.find(node => node?.props?.label === 'Còn theo đơn');
  assert.equal(remaining.props.value, '2');
  assert.equal(remaining.props.unit, 'Cái');
  selectedItemId = 'line-2';
  const reassigned = collect(ReviewLineCard(render().props.children.props.renderItem({ index: 0 }).props));
  assert.ok(reassigned.includes('Mũ bảo hộ công trình'));
  assert.equal(reassigned.find(node => node?.props?.label === 'Còn theo đơn').props.value, '3');
  selectedItemId = '';
  const unselected = render().props.children.props.renderItem({ index: 0 });
  assert.ok(!collect(ReviewLineCard(unselected.props)).some(node => node?.props?.label === 'Còn theo đơn'));
  const footer = list.props.ListFooterComponent;
  const replace = footer.props.children.find(node => node?.props?.label === 'Chọn tệp khác');
  replace.props.onPress(); await Promise.resolve();
  assert.equal(confirmations, 1); assert.equal(replacements, 1);
  const beforeSwitch = resets;
  ocr.importId = 'import-2'; ocr.documentImport.data = { ...item, id: 'import-2' }; render();
  assert.ok(resets > beforeSwitch, 'a different import must not retain the prior form');
  assert.equal(resetHeader.warehouseName, 'Đà Nẵng');
  ocr.importId = 'mismatched-warehouse';
  ocr.documentImport.data = { ...item, review: { ...item.review, hasWarehouseMismatch: true,
    extraction: { warehouseName: { value: 'Hà Nội', source: 'AiExtracted' } } } };
  render();
  assert.equal(resetHeader.warehouseName, 'Hà Nội');
  ocr.importId = 'manually-edited-warehouse';
  ocr.documentImport.data = { ...item, review: { ...item.review,
    extraction: { warehouseName: { value: 'ĐÀ NẴNG', source: 'UserEdited' } } } };
  render();
  assert.equal(resetHeader.warehouseName, 'ĐÀ NẴNG');
  assert.deepEqual(navigations, []);
  form.formState.isDirty = false; ocr.goodsReceiptId = 'receipt-verified-by-hook'; render();
  assert.ok(resets > 0);
  context.receipt.data = { id: 'receipt-verified-by-hook', receiptCode: 'PNH000007' };
  assert.equal(codeInput().props.value, 'PNH000007', 'resume shows the actual saved receipt code, not the next suggestion');
  assert.deepEqual(navigations, [], 'creation alone must not navigate away before submit completes');
  completion.done = true; render();
  assert.deepEqual(navigations, [{ pathname: '/(account)/receiving/[id]', params: { id: 'request-1', receiptId: 'receipt-verified-by-hook' } }]);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  ocr.goodsReceiptId = 'receipt-next';
  let allowNavigation = false;
  exit = { async request(action) { if (allowNavigation) action(); } };
  render(); await Promise.resolve(); await Promise.resolve();
  assert.equal(navigations.length, 1, 'blocked boundary cannot dispatch');
  allowNavigation = true;
  render(); assert.equal(navigations.length, 1, 'no immediate retry loop');
  t.mock.timers.tick(5000); render(); await Promise.resolve();
  assert.equal(navigations.length, 2, 'a blocked attempt retries after boundary becomes clean');
  assert.equal(navigations[1].params.receiptId, 'receipt-next');
  completion.done = false;
  ocr.goodsReceiptId = null;
  let retries = 0; ocr.reviewNeedsRefresh = true; ocr.refreshReview = async () => { retries++; };
  render().props.children.props.ListFooterComponent.props.children.find(node => node?.props?.label === 'Tải lại kết quả kiểm tra').props.onPress();
  assert.equal(retries, 1); ocr.reviewNeedsRefresh = false;
  form.formState.isDirty = true; exit = null;
  const beforeAlert = replacements;
  const replacementButton = () => render().props.children.props.ListFooterComponent.props.children.find(node => node?.props?.label === 'Chọn tệp khác');
  replacementButton().props.onPress();
  assert.equal(alerts.length, 1); assert.equal(replacements, beforeAlert);
  ocr.importId = 'import-3'; render();
  alerts[0][2][1].onPress(); assert.equal(replacements, beforeAlert, 'stale confirmation cannot discard a replacement document');
  replacementButton().props.onPress(); alerts[1][2][1].onPress();
  assert.equal(replacements, beforeAlert + 1);

});


test('successful upload during blur or unmount keeps its task recovery ID', async () => {
  for (const exit of ['blur', 'unmount']) {
    const f = fixture(); const pending = f.render().choose('library');
    f.picker.resolve({ canceled: false, assets: [{ uri: 'photo', mimeType: 'image/jpeg', fileSize: 100 }] });
    f.token.resolve(); await new Promise(resolve => setImmediate(resolve));
    f[exit](); f.response.resolve('new-import'); await pending;
    assert.equal(f.context.client.getQueryData(['warehouse-1', 'task', 'request-1']).activeDocumentImportId, 'new-import');
    if (exit === 'unmount') assert.equal(f.remount().importId, 'new-import');
    else assert.equal(f.focus().importId, 'new-import');
  }
});

test('a committed response after a session change cannot repopulate the old cache or current screen', async () => {
  const f = fixture(); const pending = f.render().draft.mutationFn(); f.token.resolve(); await Promise.resolve();
  f.session.loginSessionId = 'session-2'; f.render(); f.context.client.clear(); f.response.resolve('old-receipt');
  assert.equal(await pending, 'old-receipt');
  assert.deepEqual(f.remembered, []); assert.equal(f.context.client.getQueryCache().getAll().length, 0);
});

test('PUT success followed by GET failure is successful but blocks draft until a verified retry', async () => {
  const f = fixture(); f.query.refetch = async () => ({ error: new Error('GET unavailable') });
  const form = { header: {}, lines: [] }; f.token.resolve(); f.response.resolve();
  const result = await f.render().review.mutationFn(form);
  assert.equal(result.submitted, form); assert.equal(result.saved, undefined);
  const blocked = f.render(); assert.equal(blocked.reviewNeedsRefresh, true);
  await assert.rejects(blocked.draft.mutationFn(), /tải lại/);
  assert.equal(f.sent.length, 1);
  f.query.refetch = async () => ({ isSuccess: true, isFetching: false, data: { id: 'import-1', status: 'NeedsReview' } });
  await blocked.refreshReview(); assert.equal(f.render().reviewNeedsRefresh, false);
});


test('OCR header inputs and warehouse acknowledgement lock during save', () => {
  const jsx = (type, props) => ({ type, props });
  const modules = {
    react: {}, 'react/jsx-runtime': { jsx, jsxs: jsx }, 'lucide-react-native': {},
    'react-native': { Pressable: 'Pressable', View: 'View', Text: 'Text', StyleSheet: { create: value => value } },
    '@/components/ui/alert-banner': { AlertBanner: 'AlertBanner' },
    '@/components/ui/button': { Button: 'Button' },
    '@/components/ui/status-pill': { StatusPill: 'StatusPill' },
    '@/components/ui/text-field': { TextField: 'TextField' },
    '@/constants/theme': { FontFamily: {}, Radius: {} }, '@/hooks/use-theme': { useTheme: () => ({}) },
  };
  const filename = path.join(__dirname, '../src/features/inbound-document-import/components/document-import-panels.tsx');
  const output = ts.transpileModule(readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const module = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${output}\n})`, { filename })(name => { assert.ok(name in modules, name); return modules[name]; }, module, module.exports);
  const collect = node => {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(collect);
    if (typeof node.type === 'function') return collect(node.type(node.props));
    return [node, ...collect(node.props?.children)];
  };
  for (const disabled of [true, false]) {
    const nodes = collect(module.exports.ReviewHeader({ disabled, item: {}, review: { lines: [], blockingErrors: [], warnings: [], hasWarehouseMismatch: true },
      header: Object.fromEntries(module.exports.HEADER_KEYS.map(key => [key, ''])), acknowledged: false, onHeaderChange() {}, onAcknowledge() {} }));
    const inputs = nodes.filter(node => node.type === 'TextField');
    assert.equal(inputs.length, 7); assert.ok(inputs.every(node => node.props.editable === !disabled));
    const checkbox = nodes.find(node => node.props?.accessibilityRole === 'checkbox');
    assert.equal(checkbox.props.disabled, disabled); assert.equal(checkbox.props.accessibilityState.disabled, disabled);
  }
});
