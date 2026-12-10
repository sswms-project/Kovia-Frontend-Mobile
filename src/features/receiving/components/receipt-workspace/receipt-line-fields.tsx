import { memo } from 'react';
import { Controller, useWatch, type UseFormReturn } from 'react-hook-form';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/text-field';
import { FontFamily, Radius } from '@/constants/theme';
import { ScanCodeButton } from '@/features/scanner/components/scan-code-button';
import { useTheme } from '@/hooks/use-theme';
import { formatQuantity } from '@/lib/number-format';

import { getFullReceiptQuantity } from '../../receiving';
import type { ReceiptForm, ReceivingTask } from '../../receiving.schema';

export interface ReceiptEditorLine {
  productId?: string; barcodeValue?: string | null; inboundRequestItemId: string; productSKU: string; productName: string;
  baseUnitId: string; baseUnitName: string; enteredUnitId: string; enteredUnitName: string;
  isLotTracked: boolean; remainingQuantity: number; conversionFactorSnapshot?: number;
}
interface ReceiptLineFieldsProps {
  readonly form: UseFormReturn<ReceiptForm>; readonly index: number; readonly item: ReceiptEditorLine;
  readonly taskLine?: ReceivingTask['lines'][number];
  readonly correction: boolean; readonly legacy: boolean; readonly busy: boolean; readonly onRemove: () => void;
}
export function parseQuantity(value: string) { return value.trim() ? Number(value.replace(',', '.')) : Number.NaN; }
export function quantityInput(value: number) { return Number.isFinite(value) ? String(value) : ''; }
export const ReceiptLineFields = memo(function ReceiptLineFields({ form, index, item, taskLine, correction, legacy, busy, onRemove }: ReceiptLineFieldsProps) {
  const theme = useTheme();
  const sku = item.productSKU;
  const receivedQty = useWatch({ control: form.control, name: `lines.${index}.receivedQty` });
  const baseQty = Number.isFinite(receivedQty) ? receivedQty : 0;
  const units = item.enteredUnitId === item.baseUnitId ? [{ id: item.baseUnitId, name: item.baseUnitName }]
    : [{ id: item.baseUnitId, name: item.baseUnitName }, { id: item.enteredUnitId, name: item.enteredUnitName }];
  const enteredUnitId = useWatch({ control: form.control, name: `lines.${index}.enteredUnitId` });
  const isBase = enteredUnitId === item.baseUnitId;
  const unitName = enteredUnitId === item.enteredUnitId ? item.enteredUnitName : item.baseUnitName;
  const factor = isBase ? 1 : item.conversionFactorSnapshot ?? 1;
  const rejectedWatch = useWatch({ control: form.control, name: `lines.${index}.rejectedQty` });
  const damagedWatch = useWatch({ control: form.control, name: `lines.${index}.damagedQty` });
  const rejectedQty = Number.isFinite(rejectedWatch) ? rejectedWatch : 0;
  const damagedQty = Number.isFinite(damagedWatch) ? damagedWatch : 0;
  function removeLine() {
    const line = form.getValues(`lines.${index}`);
    const hasEnteredData = Number.isFinite(line?.receivedQty) || (line?.rejectedQty ?? 0) > 0 ||
      (line?.damagedQty ?? 0) > 0 || !!line?.exceptionReason.trim() || !!line?.lotNumber.trim() ||
      !!line?.manufacturedDate.trim() || !!line?.expiryDate.trim();
    if (!hasEnteredData) { onRemove(); return; }
    Alert.alert('Bỏ dòng hàng đã nhập?', `Số liệu của ${sku} sẽ bị xóa khỏi phiếu.`, [
      { text: 'Giữ lại', style: 'cancel' },
      { text: 'Bỏ dòng', style: 'destructive', onPress: onRemove },
    ]);
  }
  const round = (value: number) => Math.round(value * 1e6) / 1e6;
  const fullQuantity = taskLine && !correction ? getFullReceiptQuantity(taskLine, enteredUnitId) : null;
  const inUnit = (quantity: number) => `${formatQuantity(quantity / factor, 6)} ${unitName}`;
  const overReceived = !correction && taskLine && baseQty * factor > taskLine.remainingQuantity + 1e-6
    ? `Vượt số lượng còn lại (còn ${inUnit(taskLine.remainingQuantity)}).` : undefined;
  const hasIssue = rejectedQty > 0 || damagedQty > 0;
  /** A reason only applies to refused or damaged goods; drop it once neither is left, as the web does. */
  function clearUnusedReason() {
    const value = form.getValues(`lines.${index}`);
    if (!(value.rejectedQty > 0) && !(value.damagedQty > 0) && value.exceptionReason)
      form.setValue(`lines.${index}.exceptionReason`, '', { shouldDirty: true });
  }
  return <View style={[styles.card, { borderColor: theme.border, backgroundColor: theme.card }]}>
    <View style={styles.header}>
      <View style={styles.headerText}>
        <Text style={[styles.name, { color: theme.text }]}>{item.productName}</Text>
        <Text style={[styles.sku, { color: theme.textSecondary }]}>{sku}</Text>
      </View>
      {!correction && <Button label="Không nhận dòng này" accessibilityLabel={`Không nhận ${sku} trong lần này`}
        variant="outline" disabled={busy} onPress={removeLine} />}
    </View>
    <Text style={[styles.text, { color: theme.textSecondary }]}>{correction || !taskLine
      ? `Số lượng trên phiếu ${formatQuantity(correction ? baseQty : item.remainingQuantity, 6)} ${correction ? unitName : item.baseUnitName}`
      : `Yêu cầu ${inUnit(taskLine.orderedQuantity)} · Đã nhận ${inUnit(taskLine.receivedQuantity)} · Còn ${inUnit(taskLine.remainingQuantity)}`}</Text>
    <Text style={[styles.quantityLabel, { color: theme.text }]}>Đơn vị nhận</Text>
    <Controller control={form.control} name={`lines.${index}.enteredUnitId`} render={({ field }) =>
      <View accessibilityRole="radiogroup" accessibilityLabel={`Đơn vị nhận ${sku}`} style={[styles.segment, { borderColor: theme.border }]}>
        {units.map(unit => { const active = field.value === unit.id; return <Pressable key={unit.id} accessibilityRole="radio" aria-checked={active}
          accessibilityState={{ disabled: busy || correction }} disabled={busy || correction}
          onPress={() => {
            if (active) return;
            field.onChange(unit.id);
            form.setValue(`lines.${index}.receivedQty`, Number.NaN);
            form.setValue(`lines.${index}.damagedQty`, 0);
            form.setValue(`lines.${index}.rejectedQty`, 0);
            clearUnusedReason();
          }}
          style={[styles.segmentItem, active && { backgroundColor: theme.primary }, (busy || correction) && styles.inactive]}>
          <Text style={[styles.segmentLabel, { color: active ? theme.onPrimary : theme.text }]}>{unit.name}</Text>
        </Pressable>; })}
      </View>} />
    <View style={styles.quantityGroup}>
    <View style={[styles.row, styles.quantityHeadings]}>
      <Text style={[styles.quantityLabel, { color: theme.text }]}>{correction ? 'SL thực nhận đã ghi' : 'SL thực nhận'}</Text>
      <Text style={[styles.quantityLabel, { color: theme.text }]}>{correction || legacy ? 'Hỏng sau khi đã nhận' : 'SL từ chối nhận'}</Text>
    </View>
    <View style={styles.row}>
      <View style={styles.cell}><Controller control={form.control} name={`lines.${index}.receivedQty`} render={({ field, fieldState }) => <TextField
        hideLabel label={`Số lượng thực nhận (${unitName})`} accessibilityLabel={`Số lượng thực nhận ${sku}`}
        value={quantityInput(field.value)} onChangeText={value => field.onChange(parseQuantity(value))} placeholder="0"
        onBlur={field.onBlur} error={fieldState.error?.message ?? overReceived} editable={!busy && !correction} keyboardType="decimal-pad" />} /></View>
      {!correction && !legacy && <View style={styles.cell}><Controller control={form.control} name={`lines.${index}.rejectedQty`} render={({ field, fieldState }) => <TextField
        hideLabel label={`Từ chối (${unitName})`} accessibilityLabel={`Số từ chối trước nhận ${sku}`} value={quantityInput(field.value)} placeholder="0"
        onChangeText={value => { field.onChange(parseQuantity(value)); clearUnusedReason(); }} onBlur={field.onBlur} error={fieldState.error?.message} editable={!busy} keyboardType="decimal-pad" />} /></View>}
      {(correction || legacy) && <View style={styles.cell}><Controller control={form.control} name={`lines.${index}.damagedQty`} render={({ field, fieldState }) => <TextField
        hideLabel label={`Hỏng (${unitName})`} accessibilityLabel={`Số hỏng ${sku}`} value={quantityInput(field.value)} placeholder="0"
        onChangeText={value => { field.onChange(parseQuantity(value)); clearUnusedReason(); }} onBlur={field.onBlur} error={fieldState.error?.message} editable={!busy} keyboardType="decimal-pad" />} /></View>}
    </View>
    </View>
    <Text style={[styles.text, { color: theme.textSecondary }]}>{`Hàng đạt: ${round(Math.max(baseQty - damagedQty, 0))} ${unitName}${correction || legacy ? '' : ` · Từ chối: ${rejectedQty} ${unitName}`} · Quy đổi: ${round(baseQty * factor)} ${item.baseUnitName}`}</Text>
    {!correction && taskLine && <Button label="Nhận toàn bộ còn lại" accessibilityLabel={`Nhận đủ ${sku}`} variant="outline"
      disabled={busy || fullQuantity === null || rejectedQty > 0 || receivedQty === fullQuantity}
      onPress={() => { if (fullQuantity !== null) form.setValue(`lines.${index}.receivedQty`, fullQuantity, { shouldDirty: true, shouldValidate: true }); }} />}
    {hasIssue && <Controller control={form.control} name={`lines.${index}.exceptionReason`} render={({ field, fieldState }) => <TextField
      label={correction || legacy ? 'Tình trạng hàng hỏng' : 'Lý do từ chối nhận'} accessibilityLabel={`Tình trạng hàng ${sku}`} placeholder="Móp, rách bao bì, sai quy cách…"
      value={field.value} onChangeText={field.onChange} onBlur={field.onBlur} error={fieldState.error?.message} editable={!busy} multiline maxLength={501} />} />}
    {item.isLotTracked && <>
      <Controller control={form.control} name={`lines.${index}.lotNumber`} render={({ field, fieldState }) => <TextField
        label="Số lô" accessibilityLabel={`Số lô ${sku}`} value={field.value} onChangeText={field.onChange} onBlur={field.onBlur}
        error={fieldState.error?.message} editable={!busy && !correction} maxLength={101} autoCapitalize="characters"
        labelAccessory={!correction && <ScanCodeButton compact label="Quét số lô" title="Quét số lô" disabled={busy}
          onScan={code => { const lot = code.trim(); if (!lot || lot.length > 100) return false; field.onChange(lot.toUpperCase()); return true; }} />} />} />
      <View style={styles.row}>
        <View style={styles.cell}><Controller control={form.control} name={`lines.${index}.manufacturedDate`} render={({ field, fieldState }) => <TextField
          label="Ngày sản xuất" accessibilityLabel={`Ngày sản xuất ${sku}`} placeholder="YYYY-MM-DD" value={field.value} onChangeText={field.onChange} onBlur={field.onBlur}
          error={fieldState.error?.message} editable={!busy && !correction} maxLength={10} autoCapitalize="none" />} /></View>
        <View style={styles.cell}><Controller control={form.control} name={`lines.${index}.expiryDate`} render={({ field, fieldState }) => <TextField
          label="Hạn sử dụng" accessibilityLabel={`Hạn sử dụng ${sku}`} placeholder="YYYY-MM-DD" value={field.value} onChangeText={field.onChange} onBlur={field.onBlur}
          error={fieldState.error?.message} editable={!busy && !correction} maxLength={10} autoCapitalize="none" />} /></View>
      </View>
    </>}
  </View>;
});
const styles = StyleSheet.create({
  card: { padding: 14, borderWidth: 1, borderRadius: Radius.lg, gap: 10 },
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 12 },
  headerText: { flexBasis: 160, flexGrow: 1, minWidth: 0, gap: 2 },
  name: { fontFamily: FontFamily.semibold, fontSize: 16, lineHeight: 24 },
  sku: { fontFamily: FontFamily.mono, fontSize: 12, lineHeight: 18 },
  text: { fontFamily: FontFamily.regular, fontSize: 13, lineHeight: 18 },
  segment: { flexDirection: 'row', borderWidth: 1, borderRadius: Radius.md, padding: 3, gap: 3 },
  segmentItem: { flex: 1, minHeight: 48, paddingVertical: 8, alignItems: 'center', justifyContent: 'center', borderRadius: Radius.base },
  segmentLabel: { fontFamily: FontFamily.semibold, fontSize: 14, lineHeight: 20 },
  inactive: { opacity: 0.5 },
  row: { flexDirection: 'row', gap: 12 },
  quantityGroup: { gap: 6 },
  quantityHeadings: { alignItems: 'flex-end' },
  quantityLabel: { flex: 1, fontFamily: FontFamily.semibold, fontSize: 13, lineHeight: 19 },
  cell: { flex: 1 },
});
