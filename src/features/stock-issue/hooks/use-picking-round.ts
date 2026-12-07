import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { AppState, Alert } from 'react-native';

import { useFormDraft } from '@/hooks/use-form-draft';
import { useExitProtection } from '@/hooks/use-screen-exit';
import { formatInventoryLocation } from '@/features/inventory/inventory.labels';
import { getApiErrorMessage, logApiError, WorkflowBlockedError } from '@/lib/api-error';
import { warehouseCommand } from '@/lib/warehouse-command';

import { stockIssueApi } from '../stock-issue.api';
import { assertPick } from '../stock-issue';
import { assertPickingRound, pickingRowKey, readPickingRound, remainingPickingQueue, writePickingRound } from '../picking-round';
import { pickFormSchema, pickingCommandSchema, pickingRoundDraftSchema, type PickingRoundDraft, type PickingRoundRow, type PickForm, type StockIssueItem } from '../stock-issue.schema';
import type { useStockIssue } from './use-stock-issue';

interface Editor { item: StockIssueItem; sourcePath: string; destinationPath: string; destinationId: string; key: string }
type Proof = Pick<PickForm, 'scannedSlotCode' | 'scannedBarcode'>;
interface Pending { key: string; body: ReturnType<typeof pickingCommandSchema.parse>; content: string }

export function usePickingRound(documentId: string, context: ReturnType<typeof useStockIssue>) {
  const [session, setSession] = useState<{ key: string; version: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [proofs, setProofs] = useState<Record<string, Proof>>({});
  const [committed, setCommitted] = useState<{ key: string; version: string } | null>(null);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [closedDraftKey, setClosedDraftKey] = useState<string | null>(null);
  const lock = useRef(false);
  const pending = useRef<Pending | null>(null);
  const writtenRows = useRef('[]');
  const verification = useRef(0);
  const lastSource = useRef<{ key: string; version: string; slotId: string; code: string } | null>(null);
  const latest = useRef(context);
  useLayoutEffect(() => { latest.current = context; });
  const form = useForm<PickForm>({ resolver: zodResolver(pickFormSchema), defaultValues: {
    stockIssueRequestItemId: '', inventoryStockId: '', pickedQuantity: Number.NaN, scannedBarcode: '', scannedSlotCode: '',
  } });
  const roundForm = useForm<PickingRoundDraft>({ resolver: zodResolver(pickingRoundDraftSchema), defaultValues: { rowsJson: '[]' } });
  const rowsJson = useWatch({ control: roundForm.control, name: 'rowsJson' }) ?? '[]';
  const pendingLine = useWatch({ control: roundForm.control, name: 'pendingLine' }) ?? null;
  let rows: PickingRoundRow[] = [];
  let draftError: string | null = null;
  try { rows = readPickingRound(rowsJson); } catch { draftError = 'Dữ liệu lượt không hợp lệ. Giữ nguyên để đối soát, không gửi lượt này.'; }
  const current = !!session && session.key === context.contextKey;
  const stale = current && session.version !== context.detail.data?.version;
  const committedHere = committed?.key === context.contextKey && committed?.version === context.detail.data?.version;
  const blocked = !current || stale || !context.allowed('Pick') || committedHere;
  const assertContext = () => {
    if (!session || latest.current.contextKey !== session.key) throw new Error('Kho hoặc phiên làm việc đã thay đổi.');
    latest.current.assertPickingContext();
  };
  const assertEditable = () => {
    assertContext();
    if (session?.version !== latest.current.detail.data?.version ||
      (committed?.key === latest.current.contextKey && committed?.version === latest.current.detail.data?.version) || !latest.current.allowed('Pick') || pending.current)
      throw new Error('Phiếu đã thay đổi hoặc lượt đang cần đối soát. Không thể sửa/gửi lượt.');
  };
  const draft = useFormDraft({ form: roundForm, feature: 'issue-pick-round', documentId,
    version: session?.version, enabled: current && context.canView, assertCurrent: assertContext,
    readValues: values => { const restored = pickingRoundDraftSchema.parse(values); readPickingRound(restored.rowsJson); return restored; },
    onRestored: () => { verification.current++; lastSource.current = null; setProofs({}); setEditor(null); setOpen(true); },
    onStaleDraft: version => {
      setSession(previous => previous?.key === latest.current.contextKey ? { ...previous, version } : previous);
      verification.current++; setProofs({}); setEditor(null);
    } });
  useEffect(() => {
    const unsubscribe = form.subscribe({ formState: { values: true }, callback: ({ values, name }) => {
      if (name !== 'pickedQuantity' || !editor || !current || blocked || pending.current || draft.recovery.status !== 'ready') return;
      roundForm.setValue('pendingLine', { itemId: editor.item.id, stockId: values.inventoryStockId ?? '',
        quantity: Number.isFinite(values.pickedQuantity) ? String(values.pickedQuantity) : '' }, { shouldDirty: true });
    } });
    return unsubscribe;
  }, [form, roundForm, editor, current, blocked, draft.recovery.status]);
  useEffect(() => {
    if (current && writtenRows.current !== rowsJson) {
      // Restoring a draft opens its overview; it cannot inherit an editor or scan proof from another load.
      writtenRows.current = rowsJson;
      verification.current++;
      lastSource.current = null;
      setEditor(null); setProofs({}); form.reset();
    }
  }, [current, rowsJson, form]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active' && !pending.current) {
        verification.current++;
        lastSource.current = null;
        setProofs({});
        form.setValue('scannedSlotCode', ''); form.setValue('scannedBarcode', '');
      }
    });
    return () => subscription.remove();
  }, [form]);
  useExitProtection(() => ({ busy: lock.current, dirty: current && form.formState.isDirty,
    keep: async () => {
      await draft.flushForExit();
    },
    discard: async () => { roundForm.setValue('pendingLine', null, { shouldDirty: true }); form.reset(); },
  }));

  async function prepare(item: StockIssueItem, inventoryStockId: string, allRows: readonly PickingRoundRow[], version: string) {
    const activeContext = latest.current;
    const key = activeContext.contextKey;
    activeContext.assertPickingContext();
    if (activeContext.detail.data?.version !== version || !activeContext.allowed('Pick')) throw new Error('Phiếu đã thay đổi. Vui lòng kiểm tra lại.');
    const destination = await stockIssueApi.destination(documentId, inventoryStockId, activeContext.access.selection.warehouseId!);
    if (latest.current.contextKey !== key) throw new Error('Kho hoặc tài khoản đã thay đổi.');
    latest.current.assertPickingContext();
    if (destination.version !== version || latest.current.detail.data?.version !== version) throw new Error('Phiếu đã thay đổi. Vui lòng kiểm tra lại lượt.');
    const source = item.pickLocations.find(location => location.inventoryStockId === inventoryStockId);
    if (!source) throw new Error('Nguồn hàng không còn trong phiếu.');
    const existing = allRows.find(row => row.stockIssueRequestItemId === item.id && row.inventoryStockId === inventoryStockId);
    const otherTotal = allRows.filter(row => row.stockIssueRequestItemId === item.id && row.inventoryStockId !== inventoryStockId)
      .reduce((sum, row) => sum + Math.round(row.pickedQuantity * 100), 0) / 100;
    const adjusted = { ...item, pickedQuantity: item.pickedQuantity + otherTotal };
    const reusable = lastSource.current;
    const scannedSlotCode = reusable?.key === key && reusable.version === version && reusable.slotId === source.slotId ? reusable.code : '';
    if (!scannedSlotCode) lastSource.current = null;
    const pendingLine = roundForm.getValues('pendingLine');
    const quantity = pendingLine?.itemId === item.id && pendingLine.stockId === inventoryStockId
      ? pendingLine.quantity.trim() ? Number(pendingLine.quantity) : Number.NaN : existing?.pickedQuantity ?? Number.NaN;
    form.reset({ stockIssueRequestItemId: item.id, inventoryStockId, pickedQuantity: quantity,
      scannedSlotCode, scannedBarcode: '', destinationStagingSlotId: destination.slotId, scannedStagingSlotCode: '' });
    setEditor({ item: adjusted, sourcePath: formatInventoryLocation(source), destinationPath: destination.path, destinationId: destination.slotId,
      key: `${item.id}:${inventoryStockId}` });
  }

  async function beginPick(item: StockIssueItem, inventoryStockId: string) {
    if (lock.current || pending.current?.key === context.contextKey || !context.allowed('Pick') || !context.detail.data?.version || committedHere) return;
    const unfinished = roundForm.getValues('pendingLine');
    if (current && unfinished && (unfinished.itemId !== item.id || unfinished.stockId !== inventoryStockId)) {
      setOpen(true); setNotice('Có dòng đang nhập dở. Tiếp tục hoặc bỏ thay đổi dòng đó trước khi chuyển sang nguồn khác.'); return;
    }
    lock.current = true; setBusy(true);
    lastSource.current = null;
    try {
      if (current && stale) throw new Error('Phiếu đã thay đổi. Kiểm tra lại lượt trước khi tiếp tục.');
      if (!current) {
        // The old operation's durable marker remains under its original account/warehouse/document scope.
        pending.current = null; setUncertain(false);
        writtenRows.current = '[]';
        roundForm.reset({ rowsJson: '[]' }); setProofs({}); setCommitted(null); setSkipped([]);
        setSession({ key: context.contextKey, version: context.detail.data.version });
        setClosedDraftKey(null);
      }
      setOpen(true); setNotice(null);
      await prepare(item, inventoryStockId, current ? rows : [], current ? session!.version : context.detail.data.version);
    } catch (failure) { setNotice(getApiErrorMessage(failure)); setEditor(null); }
    finally { lock.current = false; setBusy(false); }
  }

  async function collect() {
    if (lock.current || !editor) return;
    await form.handleSubmit(async values => {
      if (lock.current) return;
      lock.current = true; setBusy(true);
      try {
        assertEditable();
        const document = latest.current.detail.data!;
        assertPick(values, document);
        if (values.destinationStagingSlotId !== editor.destinationId) throw new Error('Điểm chờ xuất đã thay đổi.');
        const key = pickingRowKey(values);
        const nextRows = [...rows.filter(row => pickingRowKey(row) !== key), {
          stockIssueRequestItemId: values.stockIssueRequestItemId, inventoryStockId: values.inventoryStockId,
          pickedQuantity: values.pickedQuantity, destinationStagingSlotId: editor.destinationId, destinationPath: editor.destinationPath,
        }];
        const nextProofs = { ...proofs, [key]: { scannedSlotCode: values.scannedSlotCode, scannedBarcode: values.scannedBarcode } };
        // Include temporary amounts across all sources when checking a single order line.
        const checked = nextRows.map(row => ({ ...row, ...(nextProofs[pickingRowKey(row)] ?? { scannedSlotCode: '', scannedBarcode: '' }) }));
        // Restored rows need rescanning, but their quantities still count toward the line total.
        const verified = checked.filter(row => nextProofs[pickingRowKey(row)]);
        assertPickingRound(verified, document);
        for (const item of document.items) {
          const total = nextRows.filter(row => row.stockIssueRequestItemId === item.id).reduce((sum, row) => sum + Math.round(row.pickedQuantity * 100), 0);
          if (total > Math.round((item.quantity - item.pickedQuantity) * 100)) throw new Error('Tổng lượng gom vượt phần còn lại của dòng hàng.');
        }
        const saved = writePickingRound(nextRows);
        writtenRows.current = saved;
        roundForm.setValue('rowsJson', saved, { shouldDirty: true });
        roundForm.setValue('pendingLine', null, { shouldDirty: true });
        setProofs(nextProofs); form.reset(); setEditor(null); setNotice(null);
        const source = editor.item.pickLocations.find(location => location.inventoryStockId === values.inventoryStockId);
        // Only a fully identified slot QR can be carried directly to the adjacent product at that same slot.
        lastSource.current = source && values.scannedSlotCode.trim().toLowerCase() === `kovia:loc:slot:${source.slotId}`.toLowerCase()
          ? { key: session!.key, version: session!.version, slotId: source.slotId, code: values.scannedSlotCode } : null;
        const next = remainingPickingQueue(document, nextRows).find(({ item, location }) => !skipped.includes(`${item.id}:${location.inventoryStockId}`));
        if (next && nextRows.length < 20) await prepare(next.item, next.location.inventoryStockId, nextRows, session!.version);
      } catch (failure) { setNotice(getApiErrorMessage(failure)); }
      finally { lock.current = false; setBusy(false); }
    })();
  }

  async function submit() {
    if (lock.current || draftError || !session) return;
    if (roundForm.getValues('pendingLine')) { setNotice('Còn dòng đang nhập dở. Kiểm tra và ghi nhận tạm hoặc bỏ thay đổi dòng trước khi xác nhận lượt.'); return; }
    lock.current = true; setBusy(true); setNotice(null);
    const sendingKey = session.key;
    const generation = verification.current;
    const invalidProof = new WorkflowBlockedError('Xác minh quét đã hết hiệu lực. Mở lại lượt và quét xác minh trước khi gửi.');
    let staged = false;
    const assertVerification = () => { if (verification.current !== generation) throw invalidProof; };
    try {
      assertContext();
      if (!pending.current) {
        assertEditable();
        const [fresh, actions] = await Promise.all([context.detail.refetch(), context.actions.refetch()]);
        assertContext();
        assertVerification();
        if (fresh.isError || actions.isError || !fresh.data || !actions.data || fresh.data.version !== session.version ||
          actions.data.currentVersion !== session.version || !actions.data.allowedActions.includes('Pick'))
          throw new Error('Chưa xác minh được phiên bản và quyền lấy hàng hiện tại. Giữ lượt để kiểm tra lại.');
        const items = rows.map(row => {
          const proof = proofs[pickingRowKey(row)];
          if (!proof) throw new Error('Có dòng cần quét lại sau khi khôi phục hoặc gián đoạn.');
          return pickFormSchema.parse({ ...row, ...proof });
        });
        assertPickingRound(items, fresh.data);
        const memory = warehouseCommand(null, { documentId, action: 'Pick', items, expectedVersion: session.version });
        const body = pickingCommandSchema.parse({ items, expectedVersion: session.version, commandId: memory.commandId });
        const immutable = { key: session.key, body, content: memory.content };
        await draft.execute({ operation: 'Pick', ...memory, documentId, expectedVersion: session.version }, () => {
          staged = true; assertVerification();
          pending.current = immutable;
          setUncertain(true);
          return stockIssueApi.pick(documentId, body, () => {
            assertVerification();
            assertContext();
            if (latest.current.detail.data?.version !== session.version) throw new Error('Phiếu đã thay đổi trước khi gửi.');
          });
        }, () => { pending.current = null; setUncertain(false); });
      } else {
        const original = pending.current;
        await draft.execute({ operation: 'Pick', commandId: original.body.commandId, content: original.content,
          documentId, expectedVersion: original.body.expectedVersion }, () => stockIssueApi.pick(documentId, original.body, assertContext));
      }
      // HTTP success is authoritative even when the following refresh fails.
      if (latest.current.contextKey !== sendingKey) return;
      setCommitted({ key: session.key, version: session.version }); pending.current = null; setUncertain(false);
      try { await draft.clear(true); }
      catch (failure) { setNotice(`Đã ghi nhận nhưng chưa dọn được nháp: ${getApiErrorMessage(failure)}. Tải lại để đối soát trước khi tạo lượt khác.`); return; }
      writtenRows.current = '[]';
      roundForm.reset({ rowsJson: '[]' }); form.reset(); setProofs({}); setEditor(null); setOpen(false); setSession(null);
      setNotice('Đã ghi nhận lượt vào khu chờ xuất. Tổng tồn kho không đổi.');
      try { await context.refresh(); }
      catch { setNotice('Đã ghi nhận lượt nhưng chưa tải lại được phiếu. Tải lại trước khi tạo lượt tiếp theo.'); }
    } catch (failure) {
      if (failure === invalidProof && staged) {
        // This local pre-dispatch guard proves that the command was never sent.
        try { await draft.afterRejectedSubmit(); pending.current = null; setUncertain(false); }
        catch (storageFailure) { setNotice(`Chưa gửi lệnh nhưng chưa khôi phục được nháp: ${getApiErrorMessage(storageFailure)}`); return; }
      }
      logApiError(failure);
      if (latest.current.contextKey === sendingKey) setNotice(pending.current
        ? `Chưa xác định kết quả. Không tạo lượt thay thế; chỉ thử lại cùng lệnh hoặc đối soát lịch sử. ${getApiErrorMessage(failure)}`
        : getApiErrorMessage(failure));
    } finally { lock.current = false; setBusy(false); }
  }

  function remove(row: PickingRoundRow) {
    if (lock.current || pending.current || blocked) return;
    Alert.alert('Bỏ dòng khỏi lượt?', 'Nếu đã gom hàng vật lý, hãy kiểm tra và trả hàng về đúng nguồn. Thao tác này chỉ bỏ dữ liệu tạm.', [
      { text: 'Giữ lại', style: 'cancel' }, { text: 'Bỏ dữ liệu tạm', style: 'destructive', onPress: () => {
        try {
          assertEditable();
          const saved = writePickingRound(readPickingRound(roundForm.getValues('rowsJson')).filter(value => pickingRowKey(value) !== pickingRowKey(row)));
          writtenRows.current = saved; roundForm.setValue('rowsJson', saved, { shouldDirty: true });
        }
        catch (failure) { setNotice(getApiErrorMessage(failure)); }
      } },
    ]);
  }
  function leaveLine(action: () => void) {
    if (lock.current || pending.current) return;
    const proceed = () => {
      try { assertEditable(); roundForm.setValue('pendingLine', null, { shouldDirty: true }); form.reset(); setEditor(null); action(); }
      catch (failure) { setNotice(getApiErrorMessage(failure)); }
    };
    if (!form.formState.isDirty) { proceed(); return; }
    Alert.alert('Dòng đang nhập chưa được ghi nhận tạm', 'Chọn Ghi nhận tạm và tiếp tục để giữ số lượng. Bỏ thay đổi ở đây chỉ bỏ dòng đang nhập, các dòng đã gom tạm vẫn được giữ.', [
      { text: 'Tiếp tục nhập', style: 'cancel' }, { text: 'Bỏ thay đổi dòng', style: 'destructive', onPress: proceed },
    ]);
  }
  async function continuePicking(exclude: readonly string[] = skipped) {
    if (lock.current || blocked || !context.detail.data) return;
    const unfinished = roundForm.getValues('pendingLine');
    if (unfinished) {
      const item = context.detail.data.items.find(item => item.id === unfinished.itemId);
      if (item) await beginPick(item, unfinished.stockId);
      else setNotice('Dòng nhập dở không còn trong phiếu. Đối chiếu lại trước khi tiếp tục.');
      return;
    }
    const next = remainingPickingQueue(context.detail.data, rows).find(({ item, location }) => !exclude.includes(`${item.id}:${location.inventoryStockId}`));
    if (next) await beginPick(next.item, next.location.inventoryStockId);
    else setNotice('Không còn nguồn chưa gom trong lượt này. Xác nhận phần đã đưa tới khu chờ xuất, hoặc mở lại nguồn từ danh sách phiếu.');
  }
  return { form, draft, hasPendingLine: current && !!pendingLine,
    resumePendingLine: () => {
      const item = context.detail.data?.items.find(item => item.id === pendingLine?.itemId);
      if (item && pendingLine) void beginPick(item, pendingLine.stockId);
      else setNotice('Dòng đang nhập không còn trong phiếu. Đối chiếu với quản lý trước khi tiếp tục.');
    },
    rows: current ? rows : [], proofs, editor: current && !stale ? editor : null, visible: current && open,
    hasDraft: closedDraftKey === context.contextKey,
    busy, blocked, pending: current && uncertain, notice: current || committed?.key === context.contextKey ? notice : null, stale, draftError,
    beginPick, collect, submit, remove,
    showSummary: () => leaveLine(() => { lastSource.current = null; setOpen(true); }),
    skip: () => leaveLine(() => {
      const next = editor ? [...skipped, editor.key] : skipped;
      setSkipped(next); void continuePicking(next);
    }),
    continuePicking: () => { void continuePicking(); },
    close: () => {
      if (lock.current) return;
      lastSource.current = null; form.reset(); setEditor(null); setOpen(false);
      if (!pending.current) {
        // Ending this draft subscription resets its stopped flag when the stored round is reopened.
        setClosedDraftKey(rows.length || pendingLine ? session?.key ?? null : null);
        setSession(null); setProofs({});
      }
    },
    resume: () => { setOpen(true); },
    edit: (row: PickingRoundRow) => {
      const item = context.detail.data?.items.find(value => value.id === row.stockIssueRequestItemId);
      if (item) void beginPick(item, row.inventoryStockId);
    },
  };
}
