import { memo } from 'react';
import { Controller, useController, useWatch, type Control, type FieldErrors } from 'react-hook-form';
import { StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { SelectionField, type SelectionOption } from '@/components/ui/selection-field';
import { StatusPill, type PillTone } from '@/components/ui/status-pill';
import { TextField } from '@/components/ui/text-field';
import { FontFamily, Radius } from '@/constants/theme';
import { LineStats } from '@/features/receiving/components/receipt-workspace/line-summary';
import type { ReceivingTask } from '@/features/receiving/receiving.schema';
import { ScanCodeButton } from '@/features/scanner/components/scan-code-button';
import { useTheme } from '@/hooks/use-theme';
import { formatQuantity } from '@/lib/number-format';

import { toQuantity, type DocumentReviewLine, type ReviewForm } from '../inbound-document-import.schema';

const STATUS: Readonly<Record<string, { label: string; tone: PillTone }>> = {
  Matched: { label: 'Khớp', tone: 'success' },
  Shortage: { label: 'Giao thiếu', tone: 'warning' },
};

interface ReviewLineCardProps {
  readonly index: number;
  readonly line: DocumentReviewLine;
  readonly control: Control<ReviewForm>;
  readonly errors?: FieldErrors<ReviewForm>['lines'];
  readonly options: readonly SelectionOption[];
  readonly selectedLine?: ReceivingTask['lines'][number];
  readonly disabled: boolean;
  readonly onSelectItem: (index: number, itemId: string) => void;
}

function ReviewLineCardBase({ index, line, control, errors, options, selectedLine, disabled, onSelectItem }: ReviewLineCardProps) {
  const theme = useTheme();
  const lineErrors = errors?.[index];
  const status = STATUS[line.status] ?? { label: 'Cần xử lý', tone: 'danger' as const };
  const name = selectedLine?.productName || line.extractedProductName || line.extractedSku;
  const sku = selectedLine?.productSKU ?? (line.extractedProductName ? line.extractedSku : null);
  const kicker = [`Dòng ${line.sourceLineNumber}`, sku].filter(Boolean).join(' · ');
  const ocrDifferences = selectedLine ? [
    line.extractedSku !== selectedLine.productSKU ? line.extractedSku : null,
    line.extractedProductName !== selectedLine.productName ? line.extractedProductName : null,
  ].filter(Boolean).join(' · ') : '';
  const { field: accepted } = useController({ control, name: `lines.${index}.confirmedQuantity` });
  const refusedText = useWatch({ control, name: `lines.${index}.damagedQuantity` });
  const acceptedQuantity = toQuantity(accepted.value ?? '');
  const refusedQuantity = toQuantity(refusedText ?? '');
  // OCR quantities are in the base unit, the same unit as the request line's remaining quantity.
  const unitSuffix = selectedLine ? ` (${selectedLine.baseUnitName})` : '';
  const fullQuantity = selectedLine && selectedLine.remainingQuantity > 0 ? selectedLine.remainingQuantity : null;
  return<View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
    <View style={styles.top}>
      <Text style={[styles.kicker, { color: theme.textSecondary }]} numberOfLines={1}>{kicker}</Text>
      <View style={styles.pills}>
        {line.isUserCorrected ? <StatusPill label="Đã hiệu chỉnh" tone="primary" /> : null}
        <StatusPill label={status.label} tone={status.tone} />
      </View>
    </View>
    <Text style={[styles.title, { color: name ? theme.text : theme.textSecondary }]}>{name || 'AI không đọc được tên hàng'}</Text>
    {ocrDifferences ? <Text style={[styles.caption, { color: theme.textSecondary }]}>OCR đọc được: {ocrDifferences}</Text> : null}
    <LineStats stats={[
      { label: 'Trên phiếu', value: line.documentQuantity === null ? '—' : String(line.documentQuantity), unit: line.extractedUnitOfMeasure },
      ...(selectedLine ? [{ label: 'Còn được nhận', value: formatQuantity(selectedLine.remainingQuantity, 6), unit: selectedLine.baseUnitName,
        detail: `Đặt ${formatQuantity(selectedLine.orderedQuantity, 6)} · đã nhận ${formatQuantity(selectedLine.receivedQuantity, 6)}` }] : []),
    ]} />
    <Controller control={control} name={`lines.${index}.inboundRequestItemId`} render={({ field }) => <View style={styles.field}>
      <SelectionField label="Dòng hàng trong yêu cầu nhập" value={field.value} options={options} disabled={disabled}
        placeholder="Chọn sản phẩm khớp" onChange={value => onSelectItem(index, value)} />
      {lineErrors?.inboundRequestItemId?.message
        ? <Text style={[styles.error, { color: theme.error }]}>{lineErrors.inboundRequestItemId.message}</Text> : null}
    </View>} />
    {/* Same fields, labels and order as manual receiving (receipt-line-fields). */}
    <View style={styles.quantityGroup}>
      <View style={[styles.row, styles.quantityHeadings]}>
        <View style={styles.receiveHeading}>
          <Text style={[styles.quantityLabel, styles.receiveLabel, { color: theme.text }]}>{`SL thực nhận${unitSuffix}`}</Text>
          {fullQuantity !== null && <Button label="Nhận đủ" variant="outline" accessibilityLabel={`Nhận đủ ${sku ?? ''}`}
            disabled={disabled || refusedQuantity > 0 || acceptedQuantity === fullQuantity}
            onPress={() => accepted.onChange(String(fullQuantity))} />}
        </View>
        <Text style={[styles.quantityLabel, { color: theme.text }]}>{`SL từ chối nhận${unitSuffix}`}</Text>
      </View>
      <View style={styles.row}>
        <View style={styles.flex}>
          <TextField hideLabel label={`Số lượng thực nhận${unitSuffix}`} accessibilityLabel={`Số lượng thực nhận ${sku ?? ''}`}
            placeholder="0" keyboardType="decimal-pad" value={accepted.value} onChangeText={accepted.onChange} onBlur={accepted.onBlur}
            editable={!disabled} error={lineErrors?.confirmedQuantity?.message} />
        </View>
        <Controller control={control} name={`lines.${index}.damagedQuantity`} render={({ field }) => <View style={styles.flex}>
          <TextField hideLabel label={`Từ chối${unitSuffix}`} accessibilityLabel={`Số từ chối trước nhận ${sku ?? ''}`}
            placeholder="0" keyboardType="decimal-pad" value={field.value} onChangeText={field.onChange} onBlur={field.onBlur}
            editable={!disabled} error={lineErrors?.damagedQuantity?.message} />
        </View>} />
      </View>
    </View>
    <Text style={[styles.summary, { color: theme.text }]}>{`Hàng đạt: ${formatQuantity(acceptedQuantity || 0, 6)} · Từ chối: ${formatQuantity(refusedQuantity || 0, 6)}`}</Text>
    <Text style={[styles.hint, { color: theme.textSecondary }]}>Từ chối: phần bên giao mang về, không vào tồn kho. Từ chối toàn bộ thì nhập 0 ở Số lượng thực nhận.</Text>
    {selectedLine?.isLotTracked ? <>
      <Controller control={control} name={`lines.${index}.lotNumber`} render={({ field }) => <TextField label="Số lô"
        value={field.value} onChangeText={field.onChange} onBlur={field.onBlur} editable={!disabled} maxLength={101}
        autoCapitalize="characters" error={lineErrors?.lotNumber?.message}
        labelAccessory={<ScanCodeButton compact label="Quét số lô" title="Quét số lô" disabled={disabled}
          onScan={code => { const lot = code.trim(); if (!lot || lot.length > 100) return false; field.onChange(lot.toUpperCase()); return true; }} />} />} />
      <View style={styles.row}>
        <Controller control={control} name={`lines.${index}.manufacturedDate`} render={({ field }) => <View style={styles.flex}>
          <TextField label="Ngày SX" placeholder="YYYY-MM-DD" maxLength={10} value={field.value} onChangeText={field.onChange} onBlur={field.onBlur}
            editable={!disabled} error={lineErrors?.manufacturedDate?.message} />
        </View>} />
        <Controller control={control} name={`lines.${index}.expiryDate`} render={({ field }) => <View style={styles.flex}>
          <TextField label="Hạn dùng" placeholder="YYYY-MM-DD" maxLength={10} value={field.value} onChangeText={field.onChange} onBlur={field.onBlur}
            editable={!disabled} error={lineErrors?.expiryDate?.message} />
        </View>} />
      </View>
    </> : null}
    <Controller control={control} name={`lines.${index}.exceptionReason`} render={({ field }) => <TextField label="Lý do từ chối nhận"
      value={field.value} onChangeText={field.onChange} onBlur={field.onBlur} editable={!disabled} multiline maxLength={501}
      placeholder="Móp, rách bao bì, sai quy cách… (nếu có)" error={lineErrors?.exceptionReason?.message} />} />

  </View>;
}
export const ReviewLineCard = memo(ReviewLineCardBase);

const styles = StyleSheet.create({
  card: { gap: 12, padding: 16, borderWidth: 1, borderRadius: Radius.xl },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  kicker: { flex: 1, fontFamily: FontFamily.medium, fontSize: 13, lineHeight: 18 },
  pills: { flexDirection: 'row', gap: 4, flexWrap: 'wrap', justifyContent: 'flex-end' },
  title: { fontFamily: FontFamily.semibold, fontSize: 16, lineHeight: 24 },
  caption: { fontFamily: FontFamily.regular, fontSize: 12, lineHeight: 16 },
  error: { fontFamily: FontFamily.regular, fontSize: 13, lineHeight: 18 },
  quantityGroup: { gap: 6 }, quantityHeadings: { alignItems: 'flex-end' },
  receiveHeading: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  receiveLabel: { flexBasis: 96 },
  quantityLabel: { flex: 1, fontFamily: FontFamily.semibold, fontSize: 13, lineHeight: 19 },
  summary: { fontFamily: FontFamily.regular, fontSize: 13, lineHeight: 18 },
  hint: { fontFamily: FontFamily.regular, fontSize: 12, lineHeight: 17, marginTop: -4 },
  field: { gap: 4 }, row: { flexDirection: 'row', gap: 12 }, flex: { flex: 1 },
});
