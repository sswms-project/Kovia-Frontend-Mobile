const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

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
  const query = { refetch: async () => undefined };
  const context = { contextKey: 'warehouse-1:request-1', documentId: 'request-1', prefix: ['warehouse-1'],
    scope: { warehouseId: 'warehouse-1' }, task: { data: { activeDocumentImportId: 'import-1' } },
    assertCurrent() {}, rememberReceipt: id => remembered.push(id), refresh: async () => undefined };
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
    'sonner-native': { toast: { error() {}, success() {} } },
    '@/config/permission-codes': { P: { GOODS_RECEIPTS_CREATE: 'create' } },
    '@/features/auth/auth.store': { useAuth: auth },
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
  return { render, context, session, picker, token, response, sent, remembered,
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

test('OCR draft response arriving after unmount never remembers a receipt', async () => {
  const f = fixture(); const state = f.render(); f.token.resolve();
  const pending = state.draft.mutationFn(); await Promise.resolve();
  assert.equal(f.sent.length, 1); f.unmount(); f.response.resolve('receipt-1');
  await assert.rejects(pending, /thay đổi/); assert.deepEqual(f.remembered, []);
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

test('actual blur invalidates an in-flight draft even without unmount', async () => {
  const f = fixture(); const state = f.render(); f.token.resolve();
  const pending = state.draft.mutationFn(); await Promise.resolve(); f.blur(); f.response.resolve('receipt-1');
  await assert.rejects(pending, /thay đổi/); assert.deepEqual(f.remembered, []);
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

test('OCR dirty review survives refetch, registers discard and confirms file replacement; remaining uses base unit', async () => {
  let protection;
  const navigations = [];
  let replacements = 0;
  let confirmations = 0;
  let resets = 0;
  const refs = [];
  let cursor = 0;
  let effects = [];
  const form = { control: {}, formState: { errors: {}, isDirty: true }, reset() { resets++; }, setValue() {} };
  const item = { status: 'ReadyForDraft', review: { lines: [{ sourceLineNumber: 1, inboundRequestItemId: 'line-1' }], extraction: {}, canCreateDraft: true } };
  const context = { canView: true, task: { data: { lines: [{ inboundRequestItemId: 'line-1', productSKU: 'SP01',
    productName: 'Product', remainingQuantity: 240, baseUnitName: 'Cái', enteredUnitName: 'Thùng' }] } } };
  const ocr = { key: 'context-1', importId: 'import-1', documentImport: { data: item },
    upload: {}, review: {}, draft: {}, reset() { replacements++; } };
  const jsx = (type, props) => ({ type, props });
  const exit = { async request(action) { confirmations++; await protection().discard(); action(); } };
  const modules = {
    react: { useCallback: callback => callback, useMemo: callback => callback(),
      useRef: value => refs[cursor++] ??= { current: value }, useEffect: effect => effects.push(effect) },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-hook-form': { useForm: () => form, useFieldArray: () => ({ fields: [] }),
      useWatch: ({ name }) => name === 'header' ? {} : name === 'lines' ? [] : false },
    '@hookform/resolvers/zod': { zodResolver() {} },
    'expo-router': { router: { replace(route) { navigations.push(route); } } },
    'lucide-react-native': {},
    'react-native': { FlatList: 'FlatList', View: 'View', Text: 'Text', StyleSheet: { create: value => value } },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    '@/components/ui/alert-banner': { AlertBanner: 'AlertBanner' },
    '@/components/ui/button': { Button: 'Button' },
    '@/constants/theme': { FontFamily: {}, Radius: {} },
    '@/features/receiving/hooks/use-receipt-context': { useReceiptContext: () => context },
    '@/hooks/use-screen-exit': { useScreenExit: () => exit, useScreenSubtitle() {}, useExitProtection: read => { protection = read; } },
    '@/hooks/use-theme': { useTheme: () => ({}) },
    '@/lib/number-format': { formatQuantity: String }, '@/lib/api-error': {},
    '../components/document-import-panels': { HEADER_KEYS: [], HEADER_ROWS: {} },
    '../components/review-line-card': { ReviewLineCard: 'ReviewLineCard' },
    '../hooks/use-inbound-document-import': { useInboundDocumentImport: () => ocr },
    '../inbound-document-import.schema': {},
  };
  const filename = path.join(__dirname, '../src/features/inbound-document-import/screens/inbound-document-import-screen.tsx');
  const output = ts.transpileModule(readFileSync(filename, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const module = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${output}\n})`, { filename })(name => {
    assert.ok(name in modules, `unexpected import ${name}`); return modules[name];
  }, module, module.exports);
  const render = () => { cursor = 0; effects = [];
    const result = module.exports.InboundDocumentImportScreen({ documentId: 'request-1' });
    effects.forEach(effect => effect()); return result;
  };
  const tree = render();
  assert.equal(protection().dirty, true); assert.equal(resets, 0);
  ocr.documentImport.data = { ...item }; render();
  assert.equal(resets, 0, 'background refresh must not discard edited values');
  const list = tree.props.children;
  const rendered = list.props.renderItem({ item: { id: 'line' }, index: 0 });
  assert.equal(rendered.props.options[0].description, 'Còn 240 Cái');
  const footer = list.props.ListFooterComponent;
  const replace = footer.props.children.find(node => node?.props?.label === 'Chọn tệp khác');
  replace.props.onPress(); await Promise.resolve();
  assert.equal(confirmations, 1); assert.equal(replacements, 1);
  const beforeSwitch = resets;
  ocr.importId = 'import-2'; ocr.documentImport.data = { ...item, id: 'import-2' }; render();
  assert.ok(resets > beforeSwitch, 'a different import must not retain the prior form');
  assert.deepEqual(navigations, []);
  form.formState.isDirty = false; ocr.goodsReceiptId = 'receipt-verified-by-hook'; render();
  assert.ok(resets > 0);
  assert.deepEqual(navigations, [{ pathname: '/(account)/receiving/[id]', params: { id: 'request-1' } }]);
});
