import { zodResolver } from '@hookform/resolvers/zod';
import { router } from 'expo-router';
import { CircleCheck, FilePlus2, Info, RotateCcw, Save } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { ActivityIndicator, Alert, FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AlertBanner } from '@/components/ui/alert-banner';
import { P } from '@/config/permission-codes';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/text-field';
import { FormDraftStatus } from '@/components/form-draft-status';
import { useFormDraft } from '@/hooks/use-form-draft';
import { formDraftStorage } from '@/lib/form-draft-storage';
import { logger } from '@/lib/logger';
import type { SelectionOption } from '@/components/ui/selection-field';
import { FontFamily, MaxContentWidth, Radius } from '@/constants/theme';
import { useReceiptContext } from '@/features/receiving/hooks/use-receipt-context';
import { createReceiptFormSchema } from '@/features/receiving/receiving.schema';
import { useReceivingLocations } from '@/features/receiving/hooks/use-receiving-locations';
import { useRefusalEvidence } from '@/features/receiving/hooks/use-refusal-evidence';
import { LocationPicker } from '@/features/receiving/components/receipt-workspace/location-picker';
import { RefusalEvidencePanel } from '@/features/receiving/components/receipt-workspace/refusal-evidence-panel';
import { receivingStagingLabel } from '@/features/receiving/receiving';
import { useExitProtection, useScreenExit, useScreenSubtitle } from '@/hooks/use-screen-exit';
import { useTheme } from '@/hooks/use-theme';
import { formatQuantity } from '@/lib/number-format';
import { getApiErrorMessage } from '@/lib/api-error';

import { FailedPanel, HEADER_KEYS, HEADER_ROWS, ReviewHeader, UploadPanel } from '../components/document-import-panels';
import { ReviewLineCard } from '../components/review-line-card';
import { useInboundDocumentImport } from '../hooks/use-inbound-document-import';
import { useCompleteOcrReceipt } from '../hooks/use-complete-ocr-receipt';
import { reviewDraftSchema, reviewFormSchema, roundQuantity, toQuantity, type DocumentImport, type ReviewForm } from '../inbound-document-import.schema';

const EMPTY_HEADER: ReviewForm['header'] = {
  documentNumber: '', inboundRequestCode: '', supplierName: '', documentDate: '', supplierDeliveryDate: '', warehouseCode: '', warehouseName: '',
};
const EMPTY_FORM: ReviewForm = { header: EMPTY_HEADER, acknowledgeWarehouseMismatch: false, lines: [] };
const STEPS = ['Chụp ảnh', 'Rà soát', 'Hoàn tất'] as const;

function toForm(item: DocumentImport | undefined): ReviewForm {
  const review = item?.review;
  if (!review) return EMPTY_FORM;
  const text = (value: number | null) => (value === null ? '' : String(value));
  const extraction = review.extraction;
  const header = Object.fromEntries(Object.keys(EMPTY_HEADER).map(key =>
    [key, extraction?.[key as keyof ReviewForm['header']]?.value ?? ''])) as ReviewForm['header'];
  // The server already compares warehouse names without accents and checks the warehouse code.
  if (header.warehouseName && review.warehouseName && !review.hasWarehouseMismatch &&
      extraction?.warehouseName?.source !== 'UserEdited') {
    header.warehouseName = review.warehouseName;
  }
  return {
    header,
    acknowledgeWarehouseMismatch: review.warehouseMismatchAcknowledged,
    lines: review.lines.map(line => {
      const total = line.confirmedQuantity ?? line.documentQuantity;
      return {
        sourceLineNumber: line.sourceLineNumber, inboundRequestItemId: line.inboundRequestItemId ?? '', isLotTracked: line.isLotTracked,
        // The server's total includes the damaged part; the form shows the accepted part, like manual receiving.
        confirmedQuantity: text(total === null ? null : roundQuantity(total - (line.damagedQuantity ?? 0))),
        damagedQuantity: text(line.damagedQuantity),
        exceptionReason: line.exceptionReason ?? '', lotNumber: line.lotNumber ?? '',
        manufacturedDate: line.manufacturedDate ?? '', expiryDate: line.expiryDate ?? '',
      };
    }),
  };
}

interface Props { readonly documentId: string }

export function InboundDocumentImportScreen({ documentId }: Props) {
  const theme = useTheme();
  const context = useReceiptContext('receiving', documentId);
  const ocr = useInboundDocumentImport(context);
  // Keep the chosen physical location when creation replaces the temporary receipt ID.
  const locations = useReceivingLocations({ ...context, receiptId: null });
  const refusal = useRefusalEvidence(context);
  const completion = useCompleteOcrReceipt(context, ocr, refusal.markAttached);
  const task = context.task.data;
  const item = ocr.documentImport.data;
  const review = item?.review ?? null;
  const busy = completion.busy || refusal.busy || ocr.picking || ocr.upload.isPending || ocr.review.isPending || ocr.draft.isPending || context.task.isFetching;
  const receiptCreated = !!(completion.receiptId || ocr.goodsReceiptId || item?.goodsReceiptId);
  const lockedByCommand = busy || receiptCreated || completion.pending || completion.creationUncertain;

  const form = useForm<ReviewForm>({ resolver: zodResolver(reviewFormSchema), defaultValues: EMPTY_FORM });
  const { fields } = useFieldArray({ control: form.control, name: 'lines' });
  const { errors, isDirty } = form.formState;
  const acknowledged = useWatch({ control: form.control, name: 'acknowledgeWarehouseMismatch' });
  const watchedLines = useWatch({ control: form.control, name: 'lines' });
  const headerValues = useWatch({ control: form.control, name: 'header' });

  const exit = useScreenExit();
  const formKey = JSON.stringify([ocr.key, ocr.importId]);
  const enteredCode = useWatch({ control: form.control, name: 'receiptCode' });
  const receivingSlotId = useWatch({ control: form.control, name: 'receivingSlotId' });
  const existingReceiptId = completion.receiptId || ocr.goodsReceiptId || item?.goodsReceiptId;
  const actualReceipt = context.receipt.data?.id === existingReceiptId ? context.receipt.data : undefined;
  const receiptCode = actualReceipt?.receiptCode ?? (enteredCode !== undefined ? enteredCode : receiptCreated ? '' : ocr.codeSuggestion.data ?? '');
  const parsedCode = createReceiptFormSchema.shape.receiptCode.safeParse(receiptCode);
  const previousKey = useRef(formKey);
  const previousItem = useRef<DocumentImport | undefined>(undefined);
  useEffect(() => {
    const changed = previousKey.current !== formKey;
    const itemChanged = previousItem.current !== item;
    previousItem.current = item;
    previousKey.current = formKey;
    if (changed || (itemChanged && !isDirty)) form.reset(toForm(item));
  }, [item, form, isDirty, formKey]);
  const draft = useFormDraft({ form, feature: 'ocr-review-content', documentId,
    lineId: ocr.importId ?? '',
    // 'accepted-qty' discards drafts saved when confirmedQuantity still held the total.
    version: item && task ? JSON.stringify(['accepted-qty', task.version, item.reviewedAt, review?.warehouseId]) : undefined,
    enabled: ocr.focused && context.canView && !!ocr.importId && !!review && !receiptCreated && context.permission(P.GOODS_RECEIPTS_CREATE),
    suspended: lockedByCommand || ocr.documentImport.isFetching,
    assertCurrent: () => {
      ocr.capture()();
      if (context.task.isError || context.task.isFetching || ocr.documentImport.isError || ocr.documentImport.isFetching || lockedByCommand)
        throw new Error('Tải lại chứng từ trước khi khôi phục hoặc lưu nội dung nhập dở.');
    },
    readValues: values => {
      const restored = reviewDraftSchema.parse(values);
      if (JSON.stringify(restored.lines.map(line => line.sourceLineNumber)) !== JSON.stringify(review?.lines.map(line => line.sourceLineNumber)))
        throw new Error('Các dòng OCR đã thay đổi. Không áp bản lưu cũ vào kết quả mới.');
      return restored;
    },
  });
  const locked = lockedByCommand || draft.recovery.status !== 'ready';
  const selectedLocation = receivingSlotId
    ? locations.query.data?.items.find(location => location.id === receivingSlotId) ?? (locations.selected?.id === receivingSlotId ? locations.selected : null)
    : locations.selected;
  useEffect(() => {
    if (!receiptCreated || !ocr.focused || !ocr.importId) return;
    try {
      const guard = ocr.capture();
      void formDraftStorage.remove(draft.scope, false, guard).catch(() => logger.warn('OCR receipt exists; local content cleanup unavailable'));
    } catch { /* The original session owns cleanup; a changed session must not remove its data. */ }
    // Cleanup targets the exact import scope after an authoritative receipt identity is available.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receiptCreated, ocr.focused, ocr.importId, draft.scope]);
  function replaceDocument() {
    const replace = () => { form.reset(EMPTY_FORM); ocr.reset(); };
    if (exit) void exit.request(replace, 'chọn tệp khác', true);
    else if (!isDirty) replace();
    else Alert.alert('Bỏ thay đổi chưa lưu?', 'Các thay đổi rà soát sẽ bị bỏ khi chọn ảnh khác.', [
      { text: 'Tiếp tục chỉnh sửa', style: 'cancel' },
      { text: 'Chọn ảnh khác', style: 'destructive', onPress: () => { if (previousKey.current === formKey && !busy) replace(); } },
    ]);
  }

  const [navigationError, setNavigationError] = useState('');
  const followed = useRef<string | null>(null);
  const retryNavigation = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [navigationAttempt, setNavigationAttempt] = useState(0);
  const navigationGeneration = useRef(0);
  useEffect(() => {
    followed.current = null;
    const generation = navigationGeneration;
    return () => { generation.current++; clearTimeout(retryNavigation.current); };
  }, [formKey, ocr.focused]);
  const openReceipt = useCallback(async (automatic = false) => {
    if (!exit || exit.leaving || !ocr.focused || !context.canView || busy || completion.pending || completion.checking ||
      completion.creationUncertain || !existingReceiptId) return false;
    let dispatched = false;
    try {
      if ([completion.receiptId, ocr.goodsReceiptId, item?.goodsReceiptId].some(id => id && id !== existingReceiptId))
        throw new Error('Các kết quả phiếu nhận không khớp. Vui lòng tải lại chứng từ trước khi tiếp tục.');
      const guard = ocr.capture();
      await exit.request(() => {
        guard();
        router.replace({ pathname: '/(account)/receiving/[id]', params: { id: documentId, receiptId: existingReceiptId } });
        dispatched = true;
      }, 'mở phiếu nhận hàng', false, automatic);
    } catch (error) { setNavigationError(getApiErrorMessage(error)); }
    return dispatched;
  }, [exit, ocr, context.canView, busy, completion.pending, completion.checking, completion.creationUncertain,
    completion.receiptId, existingReceiptId, item, documentId]);
  useEffect(() => {
    const key = `${formKey}:${existingReceiptId}`;
    if (!ocr.focused || !context.canView || !completion.done || busy || completion.pending || completion.checking ||
      completion.creationUncertain || !existingReceiptId || followed.current === key) return;
    followed.current = key;
    const generation = navigationGeneration.current;
    void openReceipt(true).then(dispatched => {
      if (dispatched || navigationGeneration.current !== generation || followed.current !== key) return;
      retryNavigation.current = setTimeout(() => {
        if (followed.current !== key) return;
        followed.current = null;
        setNavigationAttempt(attempt => attempt + 1);
      }, 5000);
    });
  }, [ocr.focused, context.canView, completion.done, busy, completion.pending, completion.checking,
    completion.creationUncertain, existingReceiptId, formKey, openReceipt, navigationAttempt]);

  useScreenSubtitle(context.canView ? task?.inboundRequestCode : undefined);
  useExitProtection(() => ({ busy }));

  const options = useMemo<readonly SelectionOption[]>(() => (task?.lines ?? []).map(line => ({
    value: line.inboundRequestItemId, label: `${line.productSKU} · ${line.productName}`,
    description: `Còn ${formatQuantity(line.remainingQuantity, 6)} ${line.baseUnitName}`,
  })), [task?.lines]);
  const requestLines = useMemo(() => new Map((task?.lines ?? []).map(line => [line.inboundRequestItemId, line])), [task?.lines]);

  const selectItem = useCallback((index: number, itemId: string) => {
    form.setValue(`lines.${index}.inboundRequestItemId`, itemId, { shouldDirty: true, shouldValidate: true });
    form.setValue(`lines.${index}.isLotTracked`, requestLines.get(itemId)?.isLotTracked ?? false, { shouldDirty: true });
  }, [form, requestLines]);

  const content = [styles.content, { backgroundColor: theme.background }];
  const header = <View style={styles.titleBlock}>
    <Text style={[styles.title, { color: theme.text }]}>Quét phiếu giao hàng bằng AI</Text>
  </View>;

  if (!context.canView) return <SafeAreaView edges={['left', 'right', 'bottom']} style={[styles.root, { backgroundColor: theme.background }]}>
    <View style={content}>
      {header}
      <AlertBanner variant="destructive" title="Không thể mở chứng từ" description={context.access.selection.notice ?? 'Bạn chưa có quyền hoặc chưa chọn kho làm việc.'}>
        <Button label="Chọn kho làm việc" onPress={() => router.navigate('/')} />
        <Button label="Kiểm tra lại quyền" variant="outline" loading={context.access.profile.isFetching} onPress={() => void context.access.refresh()} />
      </AlertBanner>
    </View>
  </SafeAreaView>;

  function body() {
    if (context.task.isLoading) return <Loading title="Đang tải yêu cầu nhập kho…" />;
    if (context.task.isError || !task) return <AlertBanner variant="destructive" title="Không tải được yêu cầu nhập kho"
      description={getApiErrorMessage(context.task.error, 'Vui lòng thử lại.')}>
      <Button label="Thử lại" onPress={() => void context.task.refetch()} />
    </AlertBanner>;
    if (ocr.upload.isPending) return <Loading title="Đang phân tích chứng từ" description="AI đang đọc phiếu, có thể mất chút thời gian." />;
    if (!ocr.importId) return <UploadPanel busy={busy} onPick={source => void ocr.choose(source)} />;
    if (ocr.documentImport.isLoading) return <Loading title="Đang tải kết quả AI…" />;
    if (ocr.documentImport.isError || !item) return <AlertBanner variant="destructive" title="Không tải được kết quả AI"
      description={getApiErrorMessage(ocr.documentImport.error, 'Vui lòng thử lại.')}>
      <Button label="Thử lại" onPress={() => void ocr.refreshReview()} />
      <Button label="Chọn tệp khác" variant="outline" onPress={replaceDocument} />
    </AlertBanner>;
    if (item.status === 'Failed' || !review) return <FailedPanel item={item} onRetry={replaceDocument} onManual={() => router.back()} />;
    return <ReviewHeader disabled={locked} item={item} review={review} acknowledged={acknowledged}
      onAcknowledge={value => form.setValue('acknowledgeWarehouseMismatch', value, { shouldDirty: true })}
      header={headerValues} headerErrors={errors.header}
      onHeaderChange={(key, value) => form.setValue(`header.${key}`, value, { shouldDirty: true, shouldValidate: true })} />;
  }

  const reviewing = !!review && !context.task.isError && item?.status !== 'Failed';
  const canDraft = reviewing && context.permission(P.GOODS_RECEIPTS_CREATE) && parsedCode.success && !ocr.documentImport.isError && !ocr.documentImport.isFetching && !completion.checking && !completion.pending && (receiptCreated || draft.recovery.status === 'ready');
  const canSubmit = context.permission(P.GOODS_RECEIPTS_SUBMIT);
  const step = canDraft ? 2 : ocr.importId ? 1 : 0;
  const notice = receiptCreated ? 'Đã tạo phiếu nháp. Tiếp tục gửi duyệt trên chính phiếu này hoặc mở phiếu để chỉnh sửa.'
    : canDraft ? (canSubmit ? 'Kiểm tra số liệu rồi gửi duyệt. Nội dung đang nhập được tự động lưu nháp.' : 'Kiểm tra số liệu rồi lưu tạo phiếu nháp. Lưu nháp chưa tăng tồn.')
    : !parsedCode.success ? 'Nhập mã phiếu nhận hợp lệ trước khi tạo nháp.'
    : ocr.reviewNeedsRefresh ? 'Đã lưu. Tải lại kết quả kiểm tra trước khi tạo nháp.' : isDirty ? 'Lưu thay đổi trước khi tạo phiếu nháp.' : 'Xử lý hết lỗi rồi lưu lại để tạo phiếu nháp.';
  // The header sits above the line list, so name its invalid fields next to the save button.
  const invalidHeader = HEADER_KEYS.filter(key => errors.header?.[key]).map(key => HEADER_ROWS[key].label);
  const hasRefused = watchedLines?.some(line => toQuantity(line.damagedQuantity) > 0);
  const hasAccepted = watchedLines?.some(line => toQuantity(line.confirmedQuantity) > 0);
  const complete = (submit: boolean) => {
    if (previousKey.current !== formKey || !parsedCode.success) return;
    void form.handleSubmit(values => completion.complete({ form: values, receiptCode: parsedCode.data, submit,
      receivingSlotId: selectedLocation?.id ?? null, refusedGoodsHandedBack: refusal.acknowledged,
      refusalEvidenceIds: refusal.files.map(file => file.id) }))();
  };
  const footer = reviewing ? <View style={styles.footer}>
    <TextField label="Mã phiếu nhận" value={receiptCode} editable={!locked} autoCapitalize="characters" maxLength={100}
      onChangeText={value => form.setValue('receiptCode', value, { shouldDirty: true })}
      error={!parsedCode.success && enteredCode !== undefined ? parsedCode.error.issues[0]?.message : undefined} />
    {!receiptCreated && <FormDraftStatus state={draft} disabled={busy || completion.pending} />}
    {ocr.codeSuggestion.isError && <AlertBanner title="Chưa lấy được mã gợi ý" description="Bạn có thể tự nhập mã phiếu nhận hoặc tải lại mã.">
      <Button label="Tải lại mã gợi ý" variant="outline" disabled={busy} onPress={() => void ocr.codeSuggestion.refetch()} />
    </AlertBanner>}
    {ocr.draft.isError && <AlertBanner title="Chưa tạo được phiếu nhận nháp" variant="destructive" description={getApiErrorMessage(ocr.draft.error)} />}
    {invalidHeader.length ? <AlertBanner variant="destructive" title="Kiểm tra lại thông tin chứng từ" description={invalidHeader.join(', ')} /> : null}
    {errors.lines?.root?.message ? <AlertBanner variant="destructive" title={errors.lines.root.message} /> : null}
    <View style={[styles.notice, { backgroundColor: canDraft ? theme.secondaryContainer : theme.backgroundElement }]}>
      {canDraft ? <CircleCheck size={18} color={theme.onSecondaryContainer} /> : <Info size={18} color={theme.textSecondary} />}
      <Text style={[styles.noticeText, { color: canDraft ? theme.onSecondaryContainer : theme.textSecondary }]}>{notice}</Text>
    </View>
    {ocr.reviewNeedsRefresh && <Button label="Tải lại kết quả kiểm tra" variant="outline" loading={ocr.documentImport.isFetching}
      disabled={busy || ocr.documentImport.isFetching} onPress={() => void ocr.refreshReview()} />}
    {canSubmit && <>
      {hasAccepted && <Button label={selectedLocation ? receivingStagingLabel(selectedLocation.displayPath) : 'Chọn vị trí nhận hàng'}
        accessibilityLabel="Chọn vị trí thực tế nhận" variant="outline" disabled={busy || completion.pending || (!receiptCreated && draft.recovery.status !== 'ready')} onPress={locations.open} />}
      {locations.query.isError && hasAccepted && <AlertBanner title="Chưa tải được vị trí nhận hàng" description={getApiErrorMessage(locations.query.error)}>
        <Button label="Tải lại vị trí" variant="outline" disabled={busy} onPress={() => void locations.query.refetch()} />
      </AlertBanner>}
      {hasRefused && <RefusalEvidencePanel state={{ ...refusal, busy: refusal.busy || completion.busy || completion.pending || (!receiptCreated && draft.recovery.status !== 'ready') }} />}
      <Text style={{ color: theme.textSecondary }}>Gửi duyệt xác nhận số hàng thực nhận vào tạm giữ chờ kiểm.</Text>
    </>}
    {completion.error && <AlertBanner title={completion.pending ? 'Cần kiểm tra lần gửi trước' : 'Chưa hoàn tất thao tác'} variant="destructive" description={completion.error} />}
    {(completion.pending || completion.checking) && <Button label="Kiểm tra lại trạng thái" variant="outline" loading={completion.busy}
      disabled={busy} onPress={() => void completion.reconcile()} />}
    {completion.creationUncertain && <AlertBanner title="Cần kiểm tra kết quả tạo nháp" description="Chọn lại thao tác lưu bên dưới để kiểm tra và tiếp tục trên cùng chứng từ. Nội dung được giữ nguyên trong lúc chưa rõ kết quả." />}
    {/* Nội dung rà soát đã tự lưu nháp; chỉ người không có quyền gửi duyệt mới cần tạo phiếu nháp. */}
    {!receiptCreated && !canSubmit && <Button label="Lưu và tạo nháp" variant="outline" loading={completion.busy} disabled={busy || !canDraft}
      onPress={() => complete(false)}
      renderIcon={color => <FilePlus2 size={18} color={color} />} />
    }
    {canSubmit && <Button label={receiptCreated ? 'Tiếp tục gửi duyệt' : 'Lưu và gửi duyệt'} loading={completion.busy}
      disabled={busy || !canDraft} onPress={() => complete(true)} renderIcon={color => <Save size={18} color={color} />} />}
    {navigationError && <AlertBanner title="Chưa mở được phiếu nhận hàng" variant="destructive" description={navigationError} />}
    {receiptCreated && <Button label="Mở phiếu nhận hàng" variant="outline"
      disabled={busy || completion.pending || completion.checking || completion.creationUncertain || !exit}
      onPress={() => { void openReceipt(); }} />}
    <Button label="Chọn tệp khác" variant="ghost" disabled={busy || receiptCreated || completion.pending || completion.checking || completion.creationUncertain} onPress={replaceDocument}
      renderIcon={color => <RotateCcw size={18} color={color} />} />
    <LocationPicker state={locations} title="Vị trí tại khu chờ cất hàng" onChoose={location => {
      locations.choose(location); form.setValue('receivingSlotId', location.id, { shouldDirty: true });
    }} />
  </View> : undefined;

  return <SafeAreaView edges={['left', 'right', 'bottom']} style={[styles.root, { backgroundColor: theme.background }]}>
    <FlatList
      data={reviewing ? fields : []}
      keyExtractor={field => field.id}
      contentContainerStyle={content}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={<View style={styles.listHeader}>{header}{task ? <Stepper step={step} /> : null}{body()}</View>}
      ListFooterComponent={footer}
      extraData={watchedLines}
      renderItem={({ index }) => {
        const line = review?.lines[index];
        if (!line) return null;
        const itemId = watchedLines?.[index]?.inboundRequestItemId ?? '';
        return <ReviewLineCard index={index} line={line} control={form.control} errors={errors.lines} options={options}
          selectedLine={requestLines.get(itemId)} disabled={locked} onSelectItem={selectItem} />;
      }}
    />
  </SafeAreaView>;
}

function Stepper({ step }: { readonly step: number }) {
  const theme = useTheme();
  return <View style={styles.stepper} accessible accessibilityLabel={`Bước ${step + 1}/${STEPS.length}: ${STEPS[step]}`}>
    {STEPS.map((label, index) => <View key={label} style={styles.step}>
      <View style={[styles.stepBar, { backgroundColor: index <= step ? theme.primary : theme.border }]} />
      <Text style={[styles.stepLabel, index === step
        ? { color: theme.text, fontFamily: FontFamily.semibold }
        : { color: theme.textSecondary }]}>{label}</Text>
    </View>)}
  </View>;
}

function Loading({ title, description }: { readonly title: string; readonly description?: string }) {
  const theme = useTheme();
  return <View style={[styles.loading, { backgroundColor: theme.card, borderColor: theme.border }]}>
    <ActivityIndicator size="large" color={theme.primary} />
    <Text style={[styles.loadingTitle, { color: theme.text }]}>{title}</Text>
    {description ? <Text style={[styles.loadingText, { color: theme.textSecondary }]}>{description}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center', padding: 20, paddingBottom: 32, gap: 16 },
  listHeader: { gap: 16 },
  titleBlock: { gap: 4 },
  title: { fontFamily: FontFamily.bold, fontSize: 22, lineHeight: 30 },
  stepper: { flexDirection: 'row', gap: 8 },
  step: { flex: 1, gap: 8 },
  stepBar: { height: 4, borderRadius: Radius.sm },
  stepLabel: { fontFamily: FontFamily.regular, fontSize: 12, lineHeight: 16 },
  footer: { gap: 12, paddingTop: 8 },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: Radius.lg },
  noticeText: { flex: 1, fontFamily: FontFamily.medium, fontSize: 14, lineHeight: 20 },
  loading: { alignItems: 'center', gap: 16, paddingVertical: 32, paddingHorizontal: 24, borderWidth: 1, borderRadius: Radius.xl },
  loadingTitle: { fontFamily: FontFamily.semibold, fontSize: 16, lineHeight: 24, textAlign: 'center' },
  loadingText: { fontFamily: FontFamily.regular, fontSize: 14, lineHeight: 21, textAlign: 'center' },
});
