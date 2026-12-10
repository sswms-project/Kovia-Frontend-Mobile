import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FieldValues, UseFormReturn } from 'react-hook-form';
import { Alert, AppState } from 'react-native';
import { toast } from 'sonner-native';
import * as Crypto from 'expo-crypto';

import { useAuth } from '@/features/auth/auth.store';
import { useWarehouseSelection } from '@/features/warehouse-access/warehouse-access.store';
import { API_BASE_URL } from '@/lib/api';
import { getApiErrorMessage, isApiErrorResponse, WorkflowBlockedError } from '@/lib/api-error';
import { DraftStorageFullError, formDraftStorage, type PendingOperation } from '@/lib/form-draft-storage';
import { useExitProtection } from './use-screen-exit';

type RecoveryStatus = 'checking' | 'choice' | 'pending' | 'error' | 'ready';

interface PendingCommand { operation: string; commandId: string; content: string; expectedVersion: string; documentId: string; receiptId?: string }

interface Options<T extends FieldValues> {
  form: UseFormReturn<T>; feature: string; documentId: string; lineId?: string; version?: string; enabled: boolean;
  assertCurrent: () => void;
  onStaleDraft?: (version: string) => void;
  reconcilePending?: (operation: PendingOperation) => Promise<void>;
  readValues?: (values: Record<string, unknown>) => T;
  onRestored?: (values: T) => void;
  suspended?: boolean;
}
function editable(values: FieldValues): Record<string, unknown> {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key,
    /scanned|scan$|confirmedSlotCode/i.test(key) ? value === null ? null : ''
      : key === 'countMethod' ? 'Manual' : /evidenceIds$/i.test(key) ? []
      : Array.isArray(value) ? value.map(item => item && typeof item === 'object' ? editable(item) : item)
      : value && typeof value === 'object' ? editable(value) : value]));
}

export function useFormDraft<T extends FieldValues>(options: Options<T>) {
  const selection = useWarehouseSelection();
  const loginSessionId = useAuth.getState().loginSessionId;
  const scope = JSON.stringify([API_BASE_URL, selection.identity, selection.warehouseId, options.feature, options.documentId, options.lineId ?? '']);
  const latest = useRef(options);
  const currentScope = useRef(scope);
  useLayoutEffect(() => { latest.current = options; currentScope.current = scope; });
  const hasVersion = !!options.version;
  const [recoveryAttempt, setRecoveryAttempt] = useState(0);
  const recoveryKey = JSON.stringify([scope, options.enabled, hasVersion, recoveryAttempt]);
  const [recovery, setRecovery] = useState<{ key: string; status: RecoveryStatus; message?: string }>({ key: recoveryKey, status: 'checking' });
  if (recovery.key !== recoveryKey) setRecovery({ key: recoveryKey, status: 'checking' });
  const recoveryGeneration = useRef(0);
  const ready = useRef(false); const pending = useRef(false); const stopped = useRef(false);
  const operation = useRef<PendingOperation | undefined>(undefined);
  const inFlight = useRef(false);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [storageState, setStorageState] = useState<{ scope: string; savedAt?: number; error?: string }>({ scope });
  const lastError = useRef('');
  const generationAtSave = useRef(0);
  const capacityPrompt = useRef(false);
  const contentVersion = useRef(options.version ?? '');
  const editRevision = useRef(0);
  const resumeAutosave = useRef<(() => void) | null>(null);
  const assertScope = () => {
    if (currentScope.current !== scope || !latest.current.enabled || !useAuth.getState().signedIn || useAuth.getState().loginSessionId !== loginSessionId ||
      useWarehouseSelection.getState().identity !== selection.identity || useWarehouseSelection.getState().warehouseId !== selection.warehouseId)
      throw new Error('Tài khoản, kho hoặc form đã thay đổi.');
  };
  const current = () => { assertScope(); latest.current.assertCurrent(); };
  function cancelTimer() { if (timer.current) clearTimeout(timer.current); timer.current = null; }
  async function save(isPending: boolean, resolvedPrevious = false) {
    current();
    const generation = generationAtSave.current;
    const revision = editRevision.current;
    const guard = () => {
      current();
      if (generation !== generationAtSave.current || (!isPending && !resolvedPrevious && (stopped.current || pending.current || latest.current.suspended)))
        throw new Error('Lượt lưu nháp đã kết thúc.');
    };
    try {
      await formDraftStorage.write({ scope, version: isPending || resolvedPrevious ? latest.current.version ?? '' : contentVersion.current, pending: isPending,
        ...(isPending && operation.current ? { operation: operation.current } : {}),
        values: editable(latest.current.form.getValues()) }, guard, resolvedPrevious);
    } catch (failure) {
      if (failure instanceof DraftStorageFullError && !capacityPrompt.current) {
        capacityPrompt.current = true;
        void chooseDraftToRemove(scope, assertScope);
      }
      throw failure;
    }
    if (generation === generationAtSave.current && currentScope.current === scope && latest.current.enabled) {
      lastError.current = '';
      capacityPrompt.current = false;
      if (revision === editRevision.current) dirty.current = false;
      setStorageState({ scope, savedAt: Date.now() });
    }
  }
  useEffect(() => {
    const generation = ++recoveryGeneration.current;
    generationAtSave.current++;
    if (!options.enabled) { ready.current = false; return; }
    let active = true; ready.current = false; pending.current = false; stopped.current = false; dirty.current = false; operation.current = undefined; inFlight.current = false;
    contentVersion.current = options.version ?? '';
    lastError.current = ''; capacityPrompt.current = false;
    const isActive = () => active && generation === recoveryGeneration.current && currentScope.current === scope && latest.current.enabled;
    const report = (status: RecoveryStatus, message?: string) => { if (isActive()) setRecovery({ key: recoveryKey, status, message }); };
    const complete = () => { ready.current = true; report('ready'); };
    void Promise.all([formDraftStorage.read(scope), formDraftStorage.pending(scope)]).then(([draft, unresolved]) => {
      if (!isActive()) return;
      assertScope();
      setStorageState({ scope });
      if (unresolved.length) {
        pending.current = true;
        report('pending', 'Có thao tác trước chưa xác định kết quả. Đối soát với máy chủ để lấy kết quả đã lưu hoặc ngăn lần gửi cũ thực thi trễ trước khi sửa tiếp.');
        Alert.alert('Cần kiểm tra chứng từ', 'Có thao tác chưa xác định kết quả. Hãy tải lại chứng từ và lịch sử hoặc nhờ quản lý đối soát. Đóng cảnh báo không xóa thông tin lệnh và không cho gửi lệnh thay thế.', [{ text: 'Đã hiểu' }]);
        return;
      }
      if (!latest.current.version) { complete(); return; }
      if (!draft) { complete(); return; }
      report('choice', 'Có dữ liệu nhập dở. Chọn khôi phục hoặc bỏ bản nháp trên thiết bị trước khi lưu.');
      const discard = async () => {
        if (!isActive()) return;
        try {
          assertScope();
          await formDraftStorage.remove(scope, false, assertScope);
          if (isActive()) complete();
        } catch (failure) { report('error', getApiErrorMessage(failure)); }
      };
      if (draft.version !== latest.current.version) {
        if (latest.current.onStaleDraft) {
          Alert.alert('Lượt nhập dở thuộc phiên bản cũ', 'Giữ số liệu để đối chiếu hàng đã gom. Không gửi dữ liệu cũ vào phiên bản mới. Chỉ bỏ nháp sau khi đã đối soát hàng thực tế.', [
            { text: 'Xem để đối soát', onPress: () => {
              if (!isActive()) return;
              try {
                assertScope();
                const values = latest.current.readValues ? latest.current.readValues(editable(draft.values)) : editable(draft.values) as T;
                latest.current.form.reset(values);
                contentVersion.current = draft.version;
                latest.current.onStaleDraft?.(draft.version);
                complete();
              } catch (failure) { report('error', getApiErrorMessage(failure)); }
            } },
            { text: 'Bỏ nháp sau đối soát', style: 'destructive', onPress: discard },
          ]);
          return;
        }
        report('choice', 'Chứng từ đã đổi phiên bản. Không gửi nội dung cũ; chỉ bỏ bản lưu sau khi đã đối chiếu hàng thực tế.');
        Alert.alert('Cần kiểm tra chứng từ', 'Chứng từ đã đổi phiên bản. Bản nháp cũ không được khôi phục vào phiên bản mới.', [
          { text: 'Giữ bản lưu', style: 'cancel' }, { text: 'Bỏ bản cũ', style: 'destructive', onPress: discard },
        ]);
        return;
      }
      Alert.alert('Khôi phục dữ liệu nhập dở?', 'Chỉ khôi phục nội dung form. Bạn cần quét lại mã, bổ sung lại ảnh và kiểm tra trước khi lưu.', [
        { text: 'Bỏ bản nháp', style: 'destructive', onPress: discard },
        { text: 'Khôi phục', onPress: () => {
          if (!isActive()) return;
          try {
            current();
            if (draft.version !== latest.current.version) throw new Error('Phiên bản đã thay đổi. Vui lòng mở lại form.');
            // Private, scoped storage contains this form's own values; submission still uses its Zod resolver.
            const values = latest.current.readValues ? latest.current.readValues(editable(draft.values)) : editable(draft.values) as T;
            latest.current.form.reset(values, { keepDefaultValues: true });
            latest.current.onRestored?.(values);
            complete(); dirty.current = true; toast.success('Đã khôi phục dữ liệu nhập dở. Vui lòng kiểm tra trước khi lưu hoặc gửi.');
          } catch (failure) { report('error', getApiErrorMessage(failure)); }
        } },
      ]);
    }).catch(failure => {
      if (isActive()) { report('error', `Không đọc được bản nháp: ${getApiErrorMessage(failure)}`); toast.error(getApiErrorMessage(failure)); }
    });
    const flush = () => {
      cancelTimer();
      if (active && ready.current && latest.current.version && !pending.current && !stopped.current && !latest.current.suspended && dirty.current)
        void save(false).catch(failure => {
          if (!active || stopped.current || pending.current || latest.current.suspended) return;
          const message = getApiErrorMessage(failure);
          setStorageState({ scope, error: message });
          if (lastError.current !== message) toast.error(`Chưa lưu được bản nháp: ${message}`);
          lastError.current = message;
        });
    };
    const subscription = options.form.watch((_values, information) => {
      // RHF reset/hydration emits without a field name; only edits should replace the stored draft.
      if (!information?.name) {
        cancelTimer(); dirty.current = false; generationAtSave.current++;
        if (!pending.current) contentVersion.current = latest.current.version ?? '';
        return;
      }
      if (!ready.current || pending.current || stopped.current || latest.current.suspended) return;
      dirty.current = true;
      editRevision.current++;
      cancelTimer(); timer.current = setTimeout(flush, 500);
    });
    resumeAutosave.current = flush;
    const appState = AppState.addEventListener('change', state => { if (state !== 'active') flush(); });
    return () => { flush(); active = false; resumeAutosave.current = null; cancelTimer(); subscription.unsubscribe(); appState.remove(); };
    // A changed version is checked on restore/save, without reopening an alert during background refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, options.enabled, hasVersion, recoveryAttempt]);
  useEffect(() => {
    if (!options.enabled || options.suspended) return;
    const resumed = setTimeout(() => resumeAutosave.current?.(), 500);
    return () => clearTimeout(resumed);
  }, [scope, options.enabled, options.suspended]);
  async function preservePending() {
    const records = await formDraftStorage.pending(scope);
    if (!records.length) throw new Error('Chưa bảo toàn được thông tin đối soát. Vui lòng kiểm tra lại.');
  }
  async function flushForExit() {
    if (!ready.current || pending.current) throw new Error('Cần kiểm tra bản nháp hoặc kết quả gửi trước khi rời.');
    current();
    if (stopped.current) return;
    cancelTimer(); await save(false); stopped.current = true;
  }
  async function discardForExit() {
    assertScope();
    if (pending.current) throw new Error('Không thể bỏ lệnh chưa xác định kết quả.');
    cancelTimer(); stopped.current = true; dirty.current = false; generationAtSave.current++;
    await formDraftStorage.remove(scope, false, assertScope); latest.current.form.reset();
  }
  useExitProtection(() => ({
    busy: options.enabled && inFlight.current,
    pending: options.enabled && pending.current,
    dirty: options.enabled && !stopped.current && (dirty.current || options.form.formState.isDirty),
    keep: options.version && ready.current && !pending.current ? flushForExit : undefined,
    discard: discardForExit, preservePending,
    resume: () => { if (!pending.current) stopped.current = false; },
    prepareClose: () => { if (pending.current) latest.current.form.reset(latest.current.form.getValues()); },
  }));
  const draft = {
    beforeSubmit: async (command?: PendingCommand, resolvedPrevious = false) => {
      if (!latest.current.version && !command) throw new Error('Chưa có phiên bản hoặc mã lệnh để bảo toàn kết quả gửi.');
      if (contentVersion.current && contentVersion.current !== latest.current.version) throw new WorkflowBlockedError('Nội dung khôi phục thuộc phiên bản cũ. Chỉ dùng đối soát, không gửi lại.');
      if (!ready.current) throw new WorkflowBlockedError('Đang kiểm tra bản nháp. Vui lòng hoàn tất bước khôi phục trước khi gửi.');
      const unresolved = await formDraftStorage.pending(scope);
      const fingerprint = command ? await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, command.content) : undefined;
      if (unresolved.some(value => !(resolvedPrevious && value.scope === scope) && (!command ||
        value.operation?.commandId !== command.commandId || value.operation?.fingerprint !== fingerprint)))
        throw new Error('Có lệnh chưa được đối soát trên chứng từ này. Không thể tạo lệnh thay thế.');
      operation.current = command ? { operation: command.operation, commandId: command.commandId, fingerprint: fingerprint!,
        expectedVersion: command.expectedVersion, documentId: command.documentId, ...(command.receiptId ? { receiptId: command.receiptId } : {}) } : undefined;
      cancelTimer(); await save(true, resolvedPrevious); pending.current = true; inFlight.current = true;
    },
    // Only call after an authoritative rejection, never after a timeout or an uncertain replay.
    afterRejectedSubmit: async () => {
      await save(false, true);
      pending.current = false; dirty.current = false; operation.current = undefined; inFlight.current = false;
    },
    clear: async (resolved = false) => {
      cancelTimer(); stopped.current = true; generationAtSave.current++;
      await formDraftStorage.remove(scope, resolved, assertScope);
      setStorageState({ scope });
      pending.current = false; dirty.current = false; operation.current = undefined; inFlight.current = false;
    },
    recordResult: async (receiptId: string) => {
      assertScope();
      if (!pending.current || !operation.current) throw new Error('Chưa có thông tin lệnh để ghi nhận phiếu đã lưu.');
      operation.current = { ...operation.current, receiptId };
      await formDraftStorage.write({ scope, version: latest.current.version ?? '', pending: true, operation: operation.current, values: editable(latest.current.form.getValues()) }, assertScope);
    },
    discardAndClose: async (close: () => void) => {
      try { await discardForExit(); close(); } catch (failure) { toast.error(getApiErrorMessage(failure)); }
    },
    settled: () => { inFlight.current = false; }, flushForExit, discardForExit, preservePending,
    /** Carry the typed values over to a newer document version the user has just been shown. */
    rebase: (version: string) => { contentVersion.current = version; },
  };
  return { ...draft,
    scope, manageStorage: () => { void chooseDraftToRemove(scope, assertScope); },
    savedAt: storageState.scope === scope ? storageState.savedAt : undefined,
    storageError: storageState.scope === scope ? storageState.error : undefined,
    flush: async () => { cancelTimer(); if (!ready.current || pending.current) throw new Error('Hoàn tất khôi phục hoặc đối soát trước khi lưu.'); await save(false); },
    recovery: recovery.key === recoveryKey && options.enabled && recovery.status !== 'checking' ? recovery
      : { status: 'checking' as const, message: recovery.key === recoveryKey && recovery.message ? recovery.message : 'Đang kiểm tra dữ liệu nhập dở trên thiết bị…' },
    retryRecovery: () => {
      if (!latest.current.enabled || inFlight.current || currentScope.current !== scope) return;
      ++recoveryGeneration.current;
      ready.current = false;
      setRecoveryAttempt(attempt => attempt + 1);
    },
    reconcilePending: async () => {
      if (inFlight.current || !latest.current.reconcilePending) return false;
      const generation = recoveryGeneration.current;
      const guard = () => {
        assertScope();
        if (generation !== recoveryGeneration.current) throw new Error('Lượt đối soát đã thay đổi. Vui lòng mở lại phiếu.');
      };
      try {
        guard();
        inFlight.current = true;
        setRecovery({ key: recoveryKey, status: 'checking', message: 'Đang đối soát thao tác với máy chủ…' });
        const records = await formDraftStorage.pending(scope);
        for (const record of records) {
          guard();
          if (!record.operation) throw new Error('Thiếu thông tin lệnh cần đối soát. Vui lòng liên hệ quản lý.');
          await latest.current.reconcilePending(record.operation);
          guard();
          await formDraftStorage.resolvePending(record.scope, record.operation, guard);
        }
        guard();
        pending.current = false; operation.current = undefined;
        ready.current = false;
        ++recoveryGeneration.current;
        setRecoveryAttempt(attempt => attempt + 1);
        return true;
      } catch (failure) {
        if (generation === recoveryGeneration.current && currentScope.current === scope && latest.current.enabled)
          setRecovery({ key: recoveryKey, status: 'pending', message: getApiErrorMessage(failure) });
        return false;
      } finally { inFlight.current = false; }
    },
    execute: async <Result,>(command: PendingCommand | undefined, send: () => Promise<Result>, onRejected?: () => void | Promise<void>): Promise<Result> => {
      const replay = pending.current;
      await draft.beforeSubmit(command);
      try { return await send(); }
      catch (failure) {
        // A rejection after an unknown earlier outcome is not proof that the first send failed.
        if (!replay && isApiErrorResponse(failure) && [400, 422].includes(failure.statusCode)) {
          try { await draft.afterRejectedSubmit(); }
          catch (storageFailure) {
            throw new Error(`${getApiErrorMessage(failure)} Chưa khôi phục được bản nháp để sửa: ${getApiErrorMessage(storageFailure)}`);
          }
          await onRejected?.();
        }
        throw failure;
      } finally { draft.settled(); }
    },
  };
}

async function chooseDraftToRemove(scope: string, assertCurrent: () => void) {
  try {
    const entries = (await formDraftStorage.list(scope)).filter(entry => !entry.pending && entry.scope !== scope);
    assertCurrent();
    if (!entries.length) { Alert.alert('Bộ nhớ nháp đã đầy', 'Không có bản nhập dở khác của tài khoản này có thể bỏ. Đối soát các lệnh đang chờ hoặc kiểm tra các kho đang làm việc.'); return; }
    const show = (position: number) => {
      assertCurrent();
      const entry = entries[position];
      Alert.alert('Chọn bản nhập dở để bỏ',
        `Bản ${position + 1}/${entries.length} · ${draftFeatureLabel(entry.feature)}\nPhiếu ${entry.documentId.slice(0, 8)} · kho ${entry.warehouseId.slice(0, 8)}\nLưu lúc ${new Date(entry.savedAt).toLocaleString('vi-VN')}\nChỉ bỏ khi không còn cần nội dung này.`, [
          { text: 'Để sau', style: 'cancel' },
          { text: 'Bản tiếp theo', onPress: () => { try { show((position + 1) % entries.length); } catch (failure) { toast.error(getApiErrorMessage(failure)); } } },
          { text: 'Bỏ bản này', style: 'destructive', onPress: () => {
            void formDraftStorage.remove(entry.scope, false, assertCurrent)
              .then(() => { assertCurrent(); toast.success('Đã bỏ bản đã chọn. Chỉnh sửa tiếp hoặc thử lưu lại phiếu hiện tại.'); })
              .catch(failure => toast.error(getApiErrorMessage(failure)));
          } },
        ]);
    };
    show(0);
  } catch (failure) { toast.error(getApiErrorMessage(failure)); }
}

function draftFeatureLabel(feature: string) {
  if (feature.includes('ocr')) return 'Rà soát phiếu giao hàng';
  if (feature.includes('return')) return 'Thực hiện trả hàng';
  if (feature.includes('transfer')) return 'Điều chuyển kho';
  if (feature.includes('issue')) return 'Xuất kho';
  if (feature.includes('count')) return 'Kiểm kê';
  if (feature.includes('relocation')) return 'Di chuyển vị trí';
  return 'Nhận và cất hàng';
}
