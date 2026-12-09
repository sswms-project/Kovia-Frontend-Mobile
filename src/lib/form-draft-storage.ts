import * as Crypto from 'expo-crypto';
import { z } from 'zod';

import { SecureStore } from './secure-store';

const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const indexKey = 'kovia.form-drafts.v1';
const chunkSize = 400;
const maxChunks = 50;
const lifetime = 24 * 60 * 60 * 1000;
export class DraftStorageFullError extends Error {
  constructor() { super('Đã đủ 12 bản lưu trên thiết bị. Chọn bỏ một bản nhập dở không còn cần; không thể bỏ lệnh đang chờ đối soát.'); }
}
const pointerSchema = z.object({ bank: z.enum(['a', 'b']), count: z.number().int().min(1).max(maxChunks) });
export const pendingOperationSchema = z.object({ operation: z.string(), commandId: z.string().min(1), fingerprint: z.string().min(1),
  expectedVersion: z.string(), documentId: z.string(), receiptId: z.string().optional() });
export type PendingOperation = z.infer<typeof pendingOperationSchema>;
const draftSchema = z.object({ schemaVersion: z.literal(1).default(1), scope: z.string(), version: z.string(), savedAt: z.number(), pending: z.boolean(),
  operation: pendingOperationSchema.optional(), values: z.record(z.string(), z.unknown()) });
type Draft = z.infer<typeof draftSchema>;
let chain: Promise<unknown> = Promise.resolve();
let epoch = 0;
const scopeEpochs = new Map<string, number>();
const expired = (draft: Draft) => !draft.pending && (Date.now() - draft.savedAt > lifetime || draft.savedAt > Date.now());
function serial<T>(operation: () => Promise<T>): Promise<T> {
  const result = chain.then(operation); chain = result.catch(() => undefined); return result;
}
async function digest(scope: string) { return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, scope); }
async function index() { return z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(12).parse(JSON.parse(await SecureStore.getItemAsync(indexKey) ?? '[]')); }
async function erase(key: string) {
  await SecureStore.deleteItemAsync(`${key}.pointer`);
  for (const bank of ['a', 'b']) for (let number = 0; number < maxChunks; number++)
    await SecureStore.deleteItemAsync(`${key}.${bank}.${number}`);
}
async function readKey(key: string): Promise<Draft | null> {
  const pointer = await SecureStore.getItemAsync(`${key}.pointer`);
  if (!pointer) return null;
  const { bank, count } = pointerSchema.parse(JSON.parse(pointer));
  const chunks = await Promise.all(Array.from({ length: count }, (_, number) => SecureStore.getItemAsync(`${key}.${bank}.${number}`)));
  if (chunks.some(chunk => chunk === null)) throw new Error('Bản nháp chưa lưu đủ. Vui lòng nhập lại.');
  return draftSchema.parse(JSON.parse(chunks.join('')));
}

export const formDraftStorage = {
  list: (scope: string) => serial(async () => {
    const owner = z.array(z.string().nullable()).parse(JSON.parse(scope)).slice(0, 2);
    const result: { scope: string; feature: string; documentId: string; warehouseId: string; savedAt: number; pending: boolean }[] = [];
    for (const key of await index()) {
      const draft = await readKey(key);
      if (!draft || expired(draft)) continue;
      const parts = z.array(z.string().nullable()).safeParse(JSON.parse(draft.scope));
      if (!parts.success || owner.some((value, position) => value !== parts.data[position])) continue;
      result.push({ scope: draft.scope, feature: parts.data[3] ?? '', documentId: parts.data[4] ?? '',
        warehouseId: parts.data[2] ?? '', savedAt: draft.savedAt, pending: draft.pending });
    }
    return result.sort((left, right) => left.savedAt - right.savedAt);
  }),
  pendingReturnTask: (context: readonly [string, string, string], taskId: string, supplier: boolean) => serial(async () => {
    for (const key of await index()) {
      const draft = await readKey(key);
      if (!draft?.pending) continue;
      const parts = z.array(z.unknown()).parse(JSON.parse(draft.scope));
      if (context.some((value, position) => value !== parts[position]) || parts[3] !== 'return-work' || draft.values.supplier !== supplier) continue;
      const command = z.object({ body: z.object({ taskId: z.string() }) }).safeParse(draft.values.command);
      if (command.success && command.data.body.taskId.toLowerCase() === taskId.toLowerCase() && draft.operation?.documentId === parts[4])
        return { documentId: z.string().parse(parts[4]) };
    }
    return null;
  }),
  read: (scope: string) => serial(async (): Promise<Draft | null> => {
    const key = await digest(scope);
    const draft = await readKey(key);
    if (!draft) return null;
    if (draft.scope !== scope) throw new Error('Bản nháp không thuộc phiên hiện tại.');
    if (expired(draft)) {
      await erase(key); return null;
    }
    return draft;
  }),
  pending: (scope: string) => serial(async () => {
    const parts = z.array(z.unknown()).parse(JSON.parse(scope));
    const result: Draft[] = [];
    for (const key of await index()) {
      const draft = await readKey(key);
      if (!draft?.pending) continue;
      const candidate = z.array(z.unknown()).parse(JSON.parse(draft.scope));
      if (parts.slice(0, 3).some((value, position) => value !== candidate[position])) continue;
      if (parts[4] === candidate[4] || parts[4] === draft.operation?.receiptId || parts[4] === draft.operation?.documentId) result.push(draft);
    }
    return result;
  }),
  write: (draft: Omit<Draft, 'savedAt' | 'schemaVersion'>, assertCurrent: () => void, resolvedPrevious = false) => {
    const originalEpoch = epoch;
    const originalScopeEpoch = scopeEpochs.get(draft.scope);
    return serial(async () => {
      const guard = () => {
        if (epoch !== originalEpoch || scopeEpochs.get(draft.scope) !== originalScopeEpoch) throw new Error('Phiên lưu nháp đã kết thúc.');
        assertCurrent();
      };
      guard();
      if (!(await SecureStore.isAvailableAsync())) throw new Error('Thiết bị chưa hỗ trợ lưu nháp an toàn.');
      const text = JSON.stringify({ ...draft, schemaVersion: 1, savedAt: Date.now() });
      const count = Math.ceil(text.length / chunkSize);
      if (count > maxChunks) throw new Error('Nội dung phiếu vượt dung lượng lưu trên thiết bị. Giữ màn hình mở và hoàn tất online hoặc lưu nháp lên máy chủ nếu có.');
      const key = await digest(draft.scope); guard();
      const existing = await readKey(key);
      if (existing?.pending && !resolvedPrevious && (!draft.pending ||
        existing.operation?.commandId !== draft.operation?.commandId || existing.operation?.fingerprint !== draft.operation?.fingerprint))
        throw new Error('Cần đối soát lệnh đang chờ trước khi thay đổi bản nháp.');
      const keys = await index();
      if (!keys.includes(key) && keys.length === 12) {
        for (let position = keys.length - 1; position >= 0; position--) {
          const stored = await readKey(keys[position]);
          if (!stored || expired(stored)) { guard(); await erase(keys.splice(position, 1)[0]); }
        }
      }
      if (!keys.includes(key)) {
        if (keys.length === 12) {
          throw new DraftStorageFullError();
        }
        keys.push(key);
        // Register before writing chunks so logout also removes an interrupted write.
      }
      guard();
      await SecureStore.setItemAsync(indexKey, JSON.stringify(keys), options);
      const previous = pointerSchema.safeParse(JSON.parse(await SecureStore.getItemAsync(`${key}.pointer`) ?? 'null'));
      const bank = previous.success && previous.data.bank === 'a' ? 'b' : 'a';
      for (let number = 0; number < count; number++) {
        guard(); await SecureStore.setItemAsync(`${key}.${bank}.${number}`, text.slice(number * chunkSize, (number + 1) * chunkSize), options);
      }
      guard();
      // Commit last; a process death retains the previous complete bank.
      await SecureStore.setItemAsync(`${key}.pointer`, JSON.stringify({ bank, count }), options);
    });
  },
  remove: (scope: string, resolved = false, assertCurrent: () => void = () => undefined) => {
    try { assertCurrent(); } catch (failure) { return Promise.reject(failure); }
    scopeEpochs.set(scope, (scopeEpochs.get(scope) ?? 0) + 1);
    return serial(async () => {
      assertCurrent();
      const key = await digest(scope);
      if (!resolved && (await readKey(key))?.pending) throw new Error('Chưa thể xóa thông tin lệnh chưa được đối soát.');
      assertCurrent();
      await erase(key);
      const keys = (await index()).filter(value => value !== key);
      await SecureStore.setItemAsync(indexKey, JSON.stringify(keys), options);
    });
  },
  resolvePending: (scope: string, expected: PendingOperation, assertCurrent: () => void) => serial(async () => {
    assertCurrent();
    const key = await digest(scope);
    const existing = await readKey(key);
    assertCurrent();
    if (!existing) return;
    if (existing.scope !== scope || !existing.pending || JSON.stringify(existing.operation) !== JSON.stringify(pendingOperationSchema.parse(expected)))
      throw new Error('Lệnh đang chờ đã thay đổi. Vui lòng kiểm tra lại trước khi đối soát.');
    scopeEpochs.set(scope, (scopeEpochs.get(scope) ?? 0) + 1);
    // Keep the editable snapshot for explicit recovery/reconciliation; never retain scan proof.
    // Update the committed bank atomically using the same double-bank protocol as normal saves.
    const restored = { ...existing, pending: false, operation: undefined, savedAt: Date.now() };
    const text = JSON.stringify(restored);
    const count = Math.ceil(text.length / chunkSize);
    if (count > maxChunks) throw new Error('Nội dung bản nháp vượt giới hạn lưu trữ.');
    const pointer = pointerSchema.parse(JSON.parse(await SecureStore.getItemAsync(`${key}.pointer`) ?? 'null'));
    const bank = pointer.bank === 'a' ? 'b' : 'a';
    for (let number = 0; number < count; number++) {
      assertCurrent();
      await SecureStore.setItemAsync(`${key}.${bank}.${number}`, text.slice(number * chunkSize, (number + 1) * chunkSize), options);
    }
    assertCurrent();
    await SecureStore.setItemAsync(`${key}.pointer`, JSON.stringify({ bank, count }), options);
  }),
  clear: () => {
    epoch++;
    return serial(async () => { for (const key of await index()) await erase(key); await SecureStore.deleteItemAsync(indexKey); });
  },
};
