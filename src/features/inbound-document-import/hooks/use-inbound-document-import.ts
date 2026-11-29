import { useMutation, useQuery } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import { useLayoutEffect, useRef, useState } from 'react';
import { useAuth } from '@/features/auth/auth.store';
import { useIsFocused } from 'expo-router/react-navigation';
import { toast } from 'sonner-native';

import { P } from '@/config/permission-codes';
import type { ReceiptContext } from '@/features/receiving/hooks/use-receipt-context';
import { getApiErrorMessage } from '@/lib/api-error';
import { logger } from '@/lib/logger';

import { inboundDocumentImportApi } from '../inbound-document-import.api';
import type { PickedDocument, ReviewForm } from '../inbound-document-import.schema';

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
  const live = useRef({ key, mounted: true, generation: 0 });
  useLayoutEffect(() => { live.current = { key, mounted: focused, generation: live.current.generation + 1 }; return () => { live.current.mounted = false; }; }, [key, focused]);
  const selecting = useRef(false);
  function capture() {
    const generation = live.current.generation;
    const originalImport = currentImport.current;
    const assertCurrent = () => {
      if (!live.current.mounted || live.current.generation !== generation || live.current.key !== key || useAuth.getState().loginSessionId !== session || currentImport.current !== originalImport)
        throw new Error('Phiên hoặc chứng từ đã thay đổi. Vui lòng mở lại công việc.');
      context.assertCurrent(P.GOODS_RECEIPTS_CREATE);
    };
    assertCurrent();
    return assertCurrent;
  }
  function isCurrent() {
    return live.current.mounted && live.current.key === key && useAuth.getState().loginSessionId === session;
  }
  const [started, setStarted] = useState<{ key: string; id: string | null; replacing: boolean } | null>(null);
  const startedId = started?.key === key ? started.id : null;
  // The task keeps pointing at the last unfinished import, so once the user replaces it only their own upload counts.
  const replacing = started?.key === key && started.replacing;
  const [picking, setPicking] = useState(false);
  const importId = startedId ?? (replacing ? null : context.task.data?.activeDocumentImportId ?? null);
  // Pin a resumed import so task refreshes cannot silently retarget an edited review.
  if (importId && started?.key !== key) setStarted({ key, id: importId, replacing: false });
  const [completed, setCompleted] = useState<{ key: string; importId: string; id: string } | null>(null);
  const goodsReceiptId = completed?.key === key && completed.importId === importId &&
    focused ? completed.id : null;
  const currentImport = useRef(importId);
  useLayoutEffect(() => { currentImport.current = importId; }, [importId]);
  const queryKey = [...context.prefix, 'document-import', inboundRequestId, session, importId];

  const documentImport = useQuery({
    queryKey, enabled: !!context.scope && !!importId, retry: false,
    queryFn: ({ signal }) => inboundDocumentImportApi.get(importId!, signal),
  });

  const upload = useMutation({
    mutationFn: async ({ document, assertCurrent }: { document: PickedDocument; assertCurrent: () => void }) => {
      assertCurrent();
      const warehouseId = context.scope?.warehouseId;
      if (!warehouseId) throw new Error('Chưa chọn kho làm việc.');
      const id = await inboundDocumentImportApi.start({ document, inboundRequestId, warehouseId }, assertCurrent);
      assertCurrent();
      setStarted({ key, id, replacing: false });
      return id;
    },
    onError: error => {
      if (!isCurrent()) return;
      logger.warn('Document import upload failed', { statusCode: (error as { statusCode?: number }).statusCode });
      toast.error(getApiErrorMessage(error, 'Không tải được chứng từ lên.'));
    },
  });

  const review = useMutation({
    mutationFn: async (form: ReviewForm) => {
      const assertCurrent = capture();
      if (!importId) throw new Error('Không tìm thấy chứng từ cần rà soát.');
      await inboundDocumentImportApi.review(importId, inboundRequestId, form, assertCurrent);
      assertCurrent();
      const refreshed = await documentImport.refetch();
      assertCurrent();
      if (refreshed.error) throw refreshed.error;
      return refreshed.data;
    },
    onError: error => { if (isCurrent()) toast.error(getApiErrorMessage(error, 'Không lưu được kết quả rà soát.')); },
  });

  const draft = useMutation({
    mutationFn: async () => {
      const assertCurrent = capture();
      if (!importId) throw new Error('Không tìm thấy chứng từ cần tạo nháp.');
      const goodsReceiptId = await inboundDocumentImportApi.createDraftReceipt(importId, assertCurrent);
      assertCurrent();
      context.rememberReceipt(goodsReceiptId);
      setCompleted({ key, importId, id: goodsReceiptId });
      // A successful command remains successful even if the follow-up read is unavailable.
      void context.refresh().catch(() => logger.warn('Receipt created; follow-up refresh unavailable'));
      toast.success('Đã tạo phiếu nhận hàng nháp');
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
    setStarted({ key, id: null, replacing: true });
    upload.reset();
  }

  return { key, importId, goodsReceiptId, documentImport, upload, review, draft, choose, picking, reset };
}
export type InboundDocumentImportState = ReturnType<typeof useInboundDocumentImport>;
