import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as Crypto from 'expo-crypto';

import { P } from '@/config/permission-codes';
import { useAuth } from '@/features/auth/auth.store';
import type { ReceiptContext } from '@/features/receiving/hooks/use-receipt-context';
import { receivingApi } from '@/features/receiving/receiving.api';
import { API_BASE_URL } from '@/lib/api';
import { getApiErrorMessage } from '@/lib/api-error';
import { formDraftStorage } from '@/lib/form-draft-storage';
import { logger } from '@/lib/logger';
import { useExitProtection } from '@/hooks/use-screen-exit';

import { inboundDocumentImportApi } from '../inbound-document-import.api';
import type { DocumentImport, ReviewForm } from '../inbound-document-import.schema';
import type { InboundDocumentImportState } from './use-inbound-document-import';

/** Always read the import first: a previous timed-out creation may already have committed. */
export async function prepareOcrReceipt(importId: string, inboundRequestId: string, form: ReviewForm,
  receiptCode: string, assertCurrent: () => void, remember: (id: string) => void,
  rememberReview: (item: DocumentImport) => void, beforeCreate: () => void = () => undefined) {
  assertCurrent();
  let current = await inboundDocumentImportApi.get(importId);
  assertCurrent();
  if (current.review?.inboundRequestId?.toLowerCase() !== inboundRequestId.toLowerCase()) throw new Error('Chứng từ không thuộc yêu cầu nhập đang mở.');
  if (!current.goodsReceiptId) {
    await inboundDocumentImportApi.review(importId, inboundRequestId, form, assertCurrent);
    assertCurrent();
    try { current = await inboundDocumentImportApi.get(importId); }
    catch (error) { throw new Error(`Đã lưu rà soát nhưng chưa kiểm tra lại được kết quả. ${getApiErrorMessage(error)}`); }
    assertCurrent();
    if (current.review?.inboundRequestId?.toLowerCase() !== inboundRequestId.toLowerCase()) throw new Error('Chứng từ không thuộc yêu cầu nhập đang mở.');
    rememberReview(current);
    if (!current.goodsReceiptId) {
      if (current.status !== 'ReadyForDraft' || !current.review?.canCreateDraft)
        throw new Error(current.review?.blockingErrors.join('\n') || 'Đã lưu rà soát. Vui lòng kiểm tra các dòng hàng và thông tin còn thiếu trước khi tạo phiếu.');
      beforeCreate();
      const id = await inboundDocumentImportApi.createDraftReceipt(importId, assertCurrent, receiptCode);
      // Record an authoritative POST result even if the user leaves while it is in flight.
      remember(id);
      return id;
    }
  }
  remember(current.goodsReceiptId);
  return current.goodsReceiptId;
}

interface CompletionInput {
  form: ReviewForm; receiptCode: string; submit: boolean; receivingSlotId: string | null;
  refusedGoodsHandedBack: boolean; refusalEvidenceIds: string[];
}

export function useCompleteOcrReceipt(context: ReceiptContext, ocr: InboundDocumentImportState, onEvidenceAttached?: (ids: readonly string[]) => void) {
  const key = JSON.stringify([ocr.key, ocr.importId]);
  const scope = JSON.stringify([API_BASE_URL, context.scope?.identity, context.scope?.warehouseId,
    'ocr-submit', context.documentId, ocr.importId ?? '']);
  const [state, setState] = useState({ key, busy: false, checking: true, pending: false, creationUncertain: false, error: '', receiptId: '', done: false });
  const current = state.key === key ? state : { key, busy: false, checking: true, pending: false, creationUncertain: false, error: '', receiptId: '', done: false };
  const live = useRef({ key, mounted: true });
  useLayoutEffect(() => {
    live.current = { key, mounted: true };
    return () => { live.current.mounted = false; };
  }, [key]);
  const lock = useRef(false);
  const session = useAuth(value => value.loginSessionId);
  const patch = (value: Partial<typeof state>) => {
    if (live.current.mounted && live.current.key === key && useAuth.getState().loginSessionId === session)
      setState(previous => ({ ...(previous.key === key ? previous : current), ...value, key }));
  };
  useEffect(() => {
    let active = true;
    if (!ocr.focused || !context.scope || !ocr.importId) return;
    void formDraftStorage.pending(scope).then(unresolved => {
      if (!active) return;
      patch({ checking: false, pending: unresolved.length > 0,
        error: unresolved.length ? 'Có lần gửi chưa xác định kết quả. Kiểm tra lại trước khi gửi tiếp.' : '' });
    }).catch(error => { if (active) patch({ checking: true, error: getApiErrorMessage(error) }); });
    return () => { active = false; };
    // Scope and focus define the recovery boundary, not background query refreshes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, scope, ocr.focused]);

  useExitProtection(() => ({ busy: current.busy, pending: current.pending,
    preservePending: async () => {
      if (!(await formDraftStorage.pending(scope)).length) throw new Error('Chưa bảo toàn được thông tin lần gửi.');
    } }));

  function capture() {
    const guard = ocr.capture();
    return () => {
      guard();
      if (useAuth.getState().loginSessionId !== session) throw new Error('Phiên đăng nhập đã thay đổi.');
    };
  }
  async function receipt(id: string) {
    const saved = await receivingApi.receipt(id, context.scope!.warehouseId, context.userId, 'receiving', context.documentId);
    if (saved.id !== id || !['Draft', 'PendingApproval', 'InspectionCorrectionRequired', 'Approved', 'Completed', 'Cancelled'].includes(saved.status))
      throw new Error('Máy chủ trả về phiếu hoặc trạng thái không hợp lệ. Vui lòng kiểm tra lại.');
    return saved;
  }
  function finish() {
    patch({ done: true });
    void context.refreshWarehouse().catch(() => logger.warn('OCR receipt committed; warehouse refresh unavailable'));
  }
  async function complete(input: CompletionInput) {
    if (lock.current || current.checking || current.pending || !ocr.importId) return;
    lock.current = true;
    patch({ busy: true, error: '', done: false });
    let receiptId = current.receiptId || ocr.goodsReceiptId || '';
    try {
      const assertCurrent = capture();
      if ((await formDraftStorage.pending(scope)).length) {
        patch({ pending: true });
        throw new Error('Cần kiểm tra lần gửi trước trước khi tiếp tục.');
      }
      assertCurrent();
      if (input.submit && receiptId) {
        const existing = await receipt(receiptId);
        assertCurrent();
        if (existing.status !== 'Draft') { patch({ receiptId, creationUncertain: false }); finish(); return; }
      }
      if (input.submit) {
        context.assertCurrent(P.GOODS_RECEIPTS_SUBMIT);
        const accepted = input.form.lines.some(line => Number(line.confirmedQuantity) > Number(line.damagedQuantity || 0));
        const refused = input.form.lines.some(line => Number(line.damagedQuantity) > 0);
        if (accepted && !input.receivingSlotId) throw new Error('Chọn vị trí thực tế chờ cất hàng trước khi gửi duyệt.');
        if (refused && (!input.refusedGoodsHandedBack || !input.refusalEvidenceIds.length))
          throw new Error('Xác nhận bên giao giữ/mang về hàng từ chối và thêm ảnh bằng chứng trước khi gửi duyệt.');
      }
      assertCurrent();
      receiptId ||= await prepareOcrReceipt(ocr.importId, context.documentId, input.form, input.receiptCode, assertCurrent,
        ocr.rememberReceipt, ocr.rememberReview, () => patch({ creationUncertain: true }));
      patch({ receiptId, creationUncertain: false });
      assertCurrent();
      if (!input.submit) { finish(); return; }
      const saved = await receipt(receiptId);
      assertCurrent();
      if (saved.status !== 'Draft') { finish(); return; }
      const actions = await receivingApi.actions(receiptId);
      assertCurrent();
      context.assertCurrent(P.GOODS_RECEIPTS_SUBMIT);
      if (actions.currentVersion !== saved.version || !actions.allowedActions.includes('Submit'))
        throw new Error('Phiếu hoặc quyền gửi duyệt đã thay đổi. Mở phiếu để kiểm tra.');
      const refused = saved.items.some(item => item.rejectedQuantity > 0);
      const accepted = saved.items.some(item => item.receivedQuantity > 0);
      if (accepted && !input.receivingSlotId) throw new Error('Chọn vị trí thực tế chờ cất hàng trước khi gửi duyệt.');
      if (refused && (!input.refusedGoodsHandedBack || !input.refusalEvidenceIds.length))
        throw new Error('Cần xác nhận và thêm ảnh bằng chứng hàng từ chối trước khi gửi duyệt.');
      const body = { commandId: Crypto.randomUUID(), expectedVersion: saved.version,
        receivingSlotId: accepted ? input.receivingSlotId : null,
        ...(refused ? { refusedGoodsHandedBack: input.refusedGoodsHandedBack, refusalEvidenceIds: input.refusalEvidenceIds } : {}) };
      const operation = { operation: 'SubmitReceipt', commandId: body.commandId,
        fingerprint: await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, JSON.stringify(body)),
        expectedVersion: saved.version, documentId: context.documentId, receiptId };
      await formDraftStorage.write({ scope, version: saved.version, pending: true, operation, values: {} }, assertCurrent);
      patch({ pending: true });
      assertCurrent();
      context.assertCurrent(P.GOODS_RECEIPTS_SUBMIT);
      await receivingApi.submit(receiptId, body, () => { assertCurrent(); context.assertCurrent(P.GOODS_RECEIPTS_SUBMIT); });
      // A response is authoritative; if the context changed, keep the marker for later reconciliation.
      assertCurrent();
      onEvidenceAttached?.(body.refusalEvidenceIds ?? []);
      await formDraftStorage.resolvePending(scope, operation, assertCurrent);
      assertCurrent();
      patch({ pending: false });
      finish();
    } catch (error) {
      const status = (error as { statusCode?: number })?.statusCode;
      if (status && status >= 400 && status < 500 && status !== 408) patch({ creationUncertain: false });
      patch({ receiptId, error: `${receiptId ? 'Đã có phiếu nhận hàng. ' : ''}${getApiErrorMessage(error)}` });
    } finally { patch({ busy: false }); lock.current = false; }
  }

  async function reconcile() {
    if (lock.current) return;
    lock.current = true; patch({ busy: true, error: '' });
    try {
      const assertCurrent = capture();
      const unresolved = await formDraftStorage.pending(scope);
      assertCurrent();
      for (const stored of unresolved) {
        const operation = stored.operation;
        if (stored.scope !== scope || operation?.operation !== 'SubmitReceipt' || !operation.receiptId || operation.documentId !== context.documentId)
          throw new Error('Có thao tác khác đang chờ. Mở phiếu nhận hàng để đối soát trước.');
        context.assertCurrent(P.GOODS_RECEIPTS_SUBMIT);
        const resolvedId = await receivingApi.resolvePending({ commandId: operation.commandId, inboundRequestId: context.documentId,
          operation: 'SubmitReceipt', expectedVersion: operation.expectedVersion, receiptId: operation.receiptId },
        () => { assertCurrent(); context.assertCurrent(P.GOODS_RECEIPTS_SUBMIT); });
        if (resolvedId !== operation.receiptId) throw new Error('Kết quả đối soát không khớp phiếu nhận. Giữ thông tin lần gửi để kiểm tra lại.');
        const saved = await receipt(operation.receiptId);
        assertCurrent();
        onEvidenceAttached?.(saved.refusalEvidence?.map(evidence => evidence.id) ?? []);
        await formDraftStorage.resolvePending(stored.scope, operation, assertCurrent);
        ocr.rememberReceipt(saved.id);
        patch({ receiptId: saved.id, done: saved.status !== 'Draft', creationUncertain: false });
        if (saved.status !== 'Draft') finish();
      }
      patch({ pending: false, checking: false });
    } catch (error) { patch({ error: getApiErrorMessage(error) }); }
    finally { patch({ busy: false }); lock.current = false; }
  }
  return { ...current, complete, reconcile };
}
