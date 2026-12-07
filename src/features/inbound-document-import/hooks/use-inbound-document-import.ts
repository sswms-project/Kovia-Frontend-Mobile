import { useMutation, useQuery } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import { useLayoutEffect, useRef, useState } from 'react';
import { useAuth } from '@/features/auth/auth.store';
import { useIsFocused } from 'expo-router/react-navigation';
import { toast } from 'sonner-native';

import { P } from '@/config/permission-codes';
import type { ReceivingTask } from '@/features/receiving/receiving.schema';
import type { ReceiptContext } from '@/features/receiving/hooks/use-receipt-context';
import { receivingApi } from '@/features/receiving/receiving.api';
import { getApiErrorMessage } from '@/lib/api-error';
import { logger } from '@/lib/logger';

import { inboundDocumentImportApi } from '../inbound-document-import.api';
import type { DocumentImport, PickedDocument, ReviewForm } from '../inbound-document-import.schema';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_TYPES = ['image/jpeg', 'image/png'];

async function pickDocument(source: 'camera' | 'library'): Promise<PickedDocument | null> {
  if (source === 'camera' && !(await ImagePicker.requestCameraPermissionsAsync()).granted)
    throw new Error('Cần cấp quyền camera để chụp phiếu giao hàng.');
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: false, quality: 0.8, exif: false, base64: false };
  const selected = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  if (selected.canceled) return null;
  const image = selected.assets[0];
  if (!image?.mimeType || !ALLOWED_TYPES.includes(image.mimeType)) throw new Error('Vui lòng dùng ảnh JPG hoặc PNG cho phiếu giao hàng.');
  if (image.fileSize !== undefined && (image.fileSize <= 0 || image.fileSize > MAX_FILE_BYTES))
    throw new Error('Ảnh phải có dữ liệu và không vượt quá 10 MB.');
  const extension = image.mimeType === 'image/png' ? 'png' : 'jpg';
  // The backend requires the file extension to match the mime type, so never trust the picker's name blindly.
  const baseName = (image.fileName ?? 'phieu-giao').replace(/\.[^.]+$/, '');
  return { uri: image.uri, mimeType: image.mimeType, fileName: `${baseName}.${extension}`, file: image.file };
}

/** Upload a delivery note for OCR, then review it and turn it into a draft goods receipt. */
export function useInboundDocumentImport(context: ReceiptContext) {
  const inboundRequestId = context.documentId;
  const focused = useIsFocused();
  const session = useAuth(state => state.loginSessionId);
  const key = `${context.contextKey}:${session}`;
  const live = useRef({ key, mounted: true, focused, generation: 0 });
  useLayoutEffect(() => { live.current = { key, mounted: true, focused, generation: live.current.generation + 1 }; return () => { live.current.mounted = false; }; }, [key, focused]);
  const selecting = useRef(false);
  function capture() {
    const generation = live.current.generation;
    const originalImport = currentImport.current;
    const assertCurrent = () => {
      if (!live.current.mounted || !live.current.focused || live.current.generation !== generation || live.current.key !== key || useAuth.getState().loginSessionId !== session || currentImport.current !== originalImport)
        throw new Error('Phiên hoặc chứng từ đã thay đổi. Vui lòng mở lại công việc.');
      context.assertCurrent(P.GOODS_RECEIPTS_CREATE);
    };
    assertCurrent();
    return assertCurrent;
  }
  function isCurrent() {
    return live.current.mounted && live.current.focused && live.current.key === key && useAuth.getState().loginSessionId === session && currentImport.current === importId;
  }
  function canRecord() {
    if (live.current.key !== key || useAuth.getState().loginSessionId !== session) return false;
    try { context.assertCurrent(P.GOODS_RECEIPTS_CREATE); return true; } catch { return false; }
  }
  function recordTask(patch: Partial<ReceivingTask>) {
    context.client.setQueryData<ReceivingTask>([...context.prefix, 'task', inboundRequestId], previous => previous ? { ...previous, ...patch } : previous);
  }
  function refreshContext() {
    void context.refresh().catch(() => logger.warn('OCR command committed; follow-up refresh unavailable'));
  }
  const [started, setStarted] = useState<{ key: string; id: string | null; replacing: boolean } | null>(null);
  const startedId = started?.key === key ? started.id : null;
  // The task keeps pointing at the last unfinished import, so once the user replaces it only their own upload counts.
  const replacing = started?.key === key && started.replacing;
  const [picking, setPicking] = useState(false);
  const importId = startedId ?? (replacing ? null : context.task.data?.activeDocumentImportId ?? null);
  // Pin a resumed import so task refreshes cannot silently retarget an edited review.
  if (importId && !context.task.isFetching && !context.task.isError && started?.key !== key) setStarted({ key, id: importId, replacing: false });
  const [completed, setCompleted] = useState<{ key: string; importId: string; id: string } | null>(null);
  const goodsReceiptId = completed?.key === key && completed.importId === importId &&
    focused ? completed.id : null;
  const [verification, setVerification] = useState<{ key: string; importId: string } | null>(null);
  const reviewNeedsRefresh = verification?.key === key && verification.importId === importId;
  const currentImport = useRef(importId);
  useLayoutEffect(() => { currentImport.current = importId; }, [importId]);
  const queryKey = [...context.prefix, 'document-import', inboundRequestId, session, importId];

  const documentImport = useQuery({
    queryKey, enabled: !!context.scope && !!importId, retry: false,
    queryFn: ({ signal }) => inboundDocumentImportApi.get(importId!, signal),
  });
  const codeSuggestion = useQuery({
    queryKey: [...queryKey, 'next-receipt-code'],
    enabled: focused && !!importId && context.permission(P.GOODS_RECEIPTS_CREATE),
    queryFn: ({ signal }) => receivingApi.nextCode(signal), retry: false, staleTime: 0, refetchOnWindowFocus: false,
  });

  const upload = useMutation({
    mutationFn: async ({ document, assertCurrent }: { document: PickedDocument; assertCurrent: () => void }) => {
      assertCurrent();
      const warehouseId = context.scope?.warehouseId;
      if (!warehouseId) throw new Error('Chưa chọn kho làm việc.');
      const id = await inboundDocumentImportApi.start({ document, inboundRequestId, warehouseId }, assertCurrent);
      // A successful POST is authoritative even if the screen blurred while it ran.
      if (canRecord()) {
        recordTask({ activeDocumentImportId: id });
        if (live.current.mounted) setStarted({ key, id, replacing: false });
        refreshContext();
      }
      return id;
    },
    onError: error => {
      if (!isCurrent()) return;
      logger.warn('Document import upload failed', { statusCode: (error as { statusCode?: number }).statusCode });
      toast.error(getApiErrorMessage(error, 'Không tải được chứng từ lên.'));
    },
  });

  async function refreshReview() {
    const refreshed = await documentImport.refetch();
    if (refreshed.isSuccess && !refreshed.isFetching && refreshed.data && canRecord() && currentImport.current === importId && live.current.mounted)
      setVerification(null);
    return refreshed;
  }

  const review = useMutation({
    mutationFn: async (form: ReviewForm) => {
      const assertCurrent = capture();
      if (!importId) throw new Error('Không tìm thấy chứng từ cần rà soát.');
      await inboundDocumentImportApi.review(importId, inboundRequestId, form, assertCurrent);
      if (!canRecord() || currentImport.current !== importId) return { submitted: form, saved: undefined };
      if (live.current.mounted) setVerification({ key, importId });
      // Do not advertise the cached ReadyForDraft result after a successful PUT.
      try {
        await context.client.invalidateQueries({ queryKey, refetchType: 'none' });
        const refreshed = await refreshReview();
        if (!refreshed.isSuccess || refreshed.isFetching || !refreshed.data) throw refreshed.error ?? new Error('Không tải được dữ liệu mới.');
        return { submitted: form, saved: refreshed.data };
      } catch {
        logger.warn('OCR review saved; verification read unavailable');
        if (isCurrent()) toast.warning('Đã lưu rà soát nhưng chưa tải lại được kết quả. Vui lòng tải lại trước khi tạo nháp.');
        return { submitted: form, saved: undefined };
      }
    },
    onError: error => { if (isCurrent()) toast.error(getApiErrorMessage(error, 'Không lưu được kết quả rà soát.')); },
  });

  const draft = useMutation({
    mutationFn: async (receiptCode?: string) => {
      const assertCurrent = capture();
      if (!importId) throw new Error('Không tìm thấy chứng từ cần tạo nháp.');
      if (reviewNeedsRefresh || context.task.isFetching || context.task.isError || documentImport.isFetching || documentImport.isError)
        throw new Error('Vui lòng tải lại kết quả rà soát trước khi tạo nháp.');
      const goodsReceiptId = await inboundDocumentImportApi.createDraftReceipt(importId, assertCurrent, receiptCode);
      if (canRecord()) {
        recordTask({ activeGoodsReceiptId: goodsReceiptId });
        context.client.setQueryData<DocumentImport>(queryKey, previous => previous ? { ...previous, goodsReceiptId, status: 'DraftReceiptCreated' } : previous);
        if (live.current.mounted && currentImport.current === importId) {
          context.rememberReceipt(goodsReceiptId);
          setCompleted({ key, importId, id: goodsReceiptId });
        }
        refreshContext();
        if (isCurrent()) toast.success('Đã tạo phiếu nhận hàng nháp');
      }
      return goodsReceiptId;
    },
    onError: error => { if (isCurrent()) toast.error(getApiErrorMessage(error, 'Không tạo được phiếu nhận hàng nháp.')); },
  });

  async function choose(source: 'camera' | 'library') {
    if (selecting.current || upload.isPending) return;
    selecting.current = true;
    setPicking(true);
    let uploading = false;
    try {
      const assertCurrent = capture();
      const document = await pickDocument(source);
      assertCurrent();
      if (document) { uploading = true; await upload.mutateAsync({ document, assertCurrent }); }
    } catch (error) {
      if (!uploading && isCurrent()) toast.error(getApiErrorMessage(error, 'Không mở được ảnh.'));
    } finally {
      selecting.current = false;
      setPicking(false);
    }
  }

  function reset() {
    setCompleted(null);
    setVerification(null);
    setStarted({ key, id: null, replacing: true });
    upload.reset();
  }

  function rememberReceipt(id: string) {
    if (!canRecord()) return;
    recordTask({ activeGoodsReceiptId: id });
    context.client.setQueryData<DocumentImport>(queryKey, previous => previous ? { ...previous, goodsReceiptId: id, status: 'DraftReceiptCreated' } : previous);
    if (live.current.mounted && currentImport.current === importId) {
      context.rememberReceipt(id);
      setCompleted({ key, importId: importId!, id });
    }
  }
  function rememberReview(item: DocumentImport) {
    if (!canRecord() || currentImport.current !== importId) return;
    context.client.setQueryData(queryKey, item);
    if (live.current.mounted) setVerification(null);
  }

  return { key, focused, importId, goodsReceiptId, reviewNeedsRefresh, refreshReview, documentImport, codeSuggestion, upload, review, draft, choose, picking, reset,
    capture, isCurrent, rememberReceipt, rememberReview };
}
export type InboundDocumentImportState = ReturnType<typeof useInboundDocumentImport>;
