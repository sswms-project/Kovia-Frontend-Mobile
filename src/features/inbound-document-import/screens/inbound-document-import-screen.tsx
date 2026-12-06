import { zodResolver } from '@hookform/resolvers/zod';
import { router } from 'expo-router';
import { CircleCheck, FilePlus2, Info, RotateCcw, Save } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { ActivityIndicator, Alert, FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AlertBanner } from '@/components/ui/alert-banner';
import { Button } from '@/components/ui/button';
import type { SelectionOption } from '@/components/ui/selection-field';
import { FontFamily, MaxContentWidth, Radius } from '@/constants/theme';
import { useReceiptContext } from '@/features/receiving/hooks/use-receipt-context';
import { useExitProtection, useScreenExit, useScreenSubtitle } from '@/hooks/use-screen-exit';
import { useTheme } from '@/hooks/use-theme';
import { formatQuantity } from '@/lib/number-format';
import { getApiErrorMessage } from '@/lib/api-error';

import { FailedPanel, HEADER_KEYS, HEADER_ROWS, ReviewHeader, UploadPanel } from '../components/document-import-panels';
import { ReviewLineCard } from '../components/review-line-card';
import { useInboundDocumentImport } from '../hooks/use-inbound-document-import';
import { reviewFormSchema, type DocumentImport, type ReviewForm } from '../inbound-document-import.schema';

const EMPTY_HEADER: ReviewForm['header'] = {
  documentNumber: '', inboundRequestCode: '', supplierName: '', documentDate: '', supplierDeliveryDate: '', warehouseCode: '', warehouseName: '',
};
const EMPTY_FORM: ReviewForm = { header: EMPTY_HEADER, acknowledgeWarehouseMismatch: false, lines: [] };
const STEPS = ['Chụp ảnh', 'Rà soát', 'Tạo phiếu nháp'] as const;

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
    lines: review.lines.map(line => ({
      sourceLineNumber: line.sourceLineNumber, inboundRequestItemId: line.inboundRequestItemId ?? '', isLotTracked: line.isLotTracked,
      confirmedQuantity: text(line.confirmedQuantity ?? line.documentQuantity), damagedQuantity: text(line.damagedQuantity),
      exceptionReason: line.exceptionReason ?? '', lotNumber: line.lotNumber ?? '',
      manufacturedDate: line.manufacturedDate ?? '', expiryDate: line.expiryDate ?? '',
    })),
  };
}

interface Props { readonly documentId: string }

export function InboundDocumentImportScreen({ documentId }: Props) {
  const theme = useTheme();
  const context = useReceiptContext('receiving', documentId);
  const ocr = useInboundDocumentImport(context);
  const task = context.task.data;
  const item = ocr.documentImport.data;
  const review = item?.review ?? null;
  const busy = ocr.picking || ocr.upload.isPending || ocr.review.isPending || ocr.draft.isPending || context.task.isFetching;

  const form = useForm<ReviewForm>({ resolver: zodResolver(reviewFormSchema), defaultValues: EMPTY_FORM });
  const { fields } = useFieldArray({ control: form.control, name: 'lines' });
  const { errors, isDirty } = form.formState;
  const acknowledged = useWatch({ control: form.control, name: 'acknowledgeWarehouseMismatch' });
  const watchedLines = useWatch({ control: form.control, name: 'lines' });
  const headerValues = useWatch({ control: form.control, name: 'header' });

  const exit = useScreenExit();
  const formKey = JSON.stringify([ocr.key, ocr.importId]);
  const previousKey = useRef(formKey);
  const previousItem = useRef<DocumentImport | undefined>(undefined);
  useEffect(() => {
    const changed = previousKey.current !== formKey;
    const itemChanged = previousItem.current !== item;
    previousItem.current = item;
    previousKey.current = formKey;
    if (changed || (itemChanged && !isDirty)) form.reset(toForm(item));
  }, [item, form, isDirty, formKey]);
  function replaceDocument() {
    const replace = () => { form.reset(EMPTY_FORM); ocr.reset(); };
    if (exit) void exit.request(replace, 'chọn tệp khác', true);
    else if (!isDirty) replace();
    else Alert.alert('Bỏ thay đổi chưa lưu?', 'Các thay đổi rà soát sẽ bị bỏ khi chọn ảnh khác.', [
      { text: 'Tiếp tục chỉnh sửa', style: 'cancel' },
      { text: 'Chọn ảnh khác', style: 'destructive', onPress: () => { if (previousKey.current === formKey && !busy) replace(); } },
    ]);
  }

  const goodsReceiptId = ocr.goodsReceiptId ?? item?.goodsReceiptId;
  useEffect(() => {
    if (ocr.focused && context.canView && goodsReceiptId && !isDirty && !busy) router.replace({ pathname: '/(account)/receiving/[id]', params: { id: documentId } });
  }, [ocr.focused, goodsReceiptId, documentId, context.canView, isDirty, busy]);

  useScreenSubtitle(context.canView ? task?.inboundRequestCode : undefined);
  useExitProtection(() => ({ busy, dirty: isDirty, discard: async () => { form.reset(toForm(item)); } }));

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
    return <ReviewHeader disabled={busy} item={item} review={review} acknowledged={acknowledged}
      onAcknowledge={value => form.setValue('acknowledgeWarehouseMismatch', value, { shouldDirty: true })}
      header={headerValues} headerErrors={errors.header}
      onHeaderChange={(key, value) => form.setValue(`header.${key}`, value, { shouldDirty: true, shouldValidate: true })} />;
  }

  const reviewing = !!review && !context.task.isError && item?.status !== 'Failed';
  const canDraft = reviewing && !ocr.reviewNeedsRefresh && !ocr.documentImport.isError && !ocr.documentImport.isFetching && !isDirty && item?.status === 'ReadyForDraft' && !!review?.canCreateDraft;
  const step = canDraft ? 2 : ocr.importId ? 1 : 0;
  const notice = canDraft ? 'Đã sẵn sàng tạo phiếu nhận hàng nháp.'
    : ocr.reviewNeedsRefresh ? 'Đã lưu. Tải lại kết quả kiểm tra trước khi tạo nháp.' : isDirty ? 'Lưu thay đổi trước khi tạo phiếu nháp.' : 'Xử lý hết lỗi rồi lưu lại để tạo phiếu nháp.';
  // The header sits above the line list, so name its invalid fields next to the save button.
  const invalidHeader = HEADER_KEYS.filter(key => errors.header?.[key]).map(key => HEADER_ROWS[key].label);
  const footer = reviewing ? <View style={styles.footer}>
    {invalidHeader.length ? <AlertBanner variant="destructive" title="Kiểm tra lại thông tin chứng từ" description={invalidHeader.join(', ')} /> : null}
    {errors.lines?.root?.message ? <AlertBanner variant="destructive" title={errors.lines.root.message} /> : null}
    <View style={[styles.notice, { backgroundColor: canDraft ? theme.secondaryContainer : theme.backgroundElement }]}>
      {canDraft ? <CircleCheck size={18} color={theme.onSecondaryContainer} /> : <Info size={18} color={theme.textSecondary} />}
      <Text style={[styles.noticeText, { color: canDraft ? theme.onSecondaryContainer : theme.textSecondary }]}>{notice}</Text>
    </View>
    {ocr.reviewNeedsRefresh && <Button label="Tải lại kết quả kiểm tra" variant="outline" loading={ocr.documentImport.isFetching}
      disabled={busy || ocr.documentImport.isFetching} onPress={() => void ocr.refreshReview()} />}
    <Button label="Lưu và kiểm tra lại" variant={canDraft ? 'outline' : 'primary'} loading={ocr.review.isPending}
      disabled={busy} onPress={() => { if (previousKey.current !== formKey) return; void form.handleSubmit(values => ocr.review.mutate(values, { onSuccess: result => { if (previousKey.current === formKey && ocr.focused) form.reset(result.saved ? toForm(result.saved) : result.submitted); } }))(); }}
      renderIcon={color => <Save size={18} color={color} />} />
    <Button label="Tạo phiếu nhận hàng nháp" loading={ocr.draft.isPending} disabled={busy || !canDraft} onPress={() => ocr.draft.mutate()}
      renderIcon={color => <FilePlus2 size={18} color={color} />} />
    <Button label="Chọn tệp khác" variant="ghost" disabled={busy} onPress={replaceDocument}
      renderIcon={color => <RotateCcw size={18} color={color} />} />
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
          selectedLine={requestLines.get(itemId)} disabled={busy} onSelectItem={selectItem} />;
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
  title: { fontFamily: FontFamily.bold, fontSize: 26, lineHeight: 34 },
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
