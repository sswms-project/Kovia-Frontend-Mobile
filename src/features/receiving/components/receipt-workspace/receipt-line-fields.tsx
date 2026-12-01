import { memo, useRef, useState } from 'react';
import { Controller, useWatch, type UseFormReturn } from 'react-hook-form';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/text-field';
import { FontFamily, Radius } from '@/constants/theme';
import { ScanCodeButton } from '@/features/scanner/components/scan-code-button';
import { useTheme } from '@/hooks/use-theme';

import { codesMatch } from '@/features/scanner/warehouse-scan';

import { getFullReceiptQuantity, getReceiptScanAllowance } from '../../receiving';
import type { ReceiptForm, ReceivingTask } from '../../receiving.schema';

export interface ReceiptEditorLine {
  productId?: string; barcodeValue?: string | null; inboundRequestItemId: string; productSKU: string; productName: string;
  baseUnitId: string; baseUnitName: string; enteredUnitId: string; enteredUnitName: string;
  isLotTracked: boolean; remainingQuantity: number; conversionFactorSnapshot?: number;
}
interface ReceiptLineFieldsProps {
  readonly form: UseFormReturn<ReceiptForm>; readonly index: number; readonly item: ReceiptEditorLine;
  readonly taskLine?: ReceivingTask['lines'][number];
  readonly initiallyExpanded?: boolean;
  readonly correction: boolean; readonly legacy: boolean; readonly busy: boolean; readonly onRemove: () => void;
}
export function parseQuantity(value: string) { return value.trim() ? Number(value.replace(',', '.')) : Number.NaN; }
export function quantityInput(value: number) { return Number.isFinite(value) ? String(value) : ''; }
export const ReceiptLineFields = memo(function ReceiptLineFields({ form, index, item, taskLine, initiallyExpanded = true, correction, legacy, busy, onRemove }: ReceiptLineFieldsProps) {
  const theme = useTheme();
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const sku = item.productSKU;
  const receivedQty = useWatch({ control: form.control, name: `lines.${index}.receivedQty` });
  const baseQty = Number.isFinite(receivedQty) ? receivedQty : 0;
  // Scans in the open session stay pending until the worker confirms them; the ref keeps rapid scans from reading a stale count.
  const [scanned, setScanned] = useState(0);
  const scanCount = useRef(0);
  function setScanCount(value: number) { scanCount.current = value; setScanned(value); }
  const units = item.enteredUnitId === item.baseUnitId ? [{ id: item.baseUnitId, name: item.baseUnitName }]
    : [{ id: item.baseUnitId, name: item.baseUnitName }, { id: item.enteredUnitId, name: item.enteredUnitName }];
  const enteredUnitId = useWatch({ control: form.control, name: `lines.${index}.enteredUnitId` });
  const isBase = enteredUnitId === item.baseUnitId;
  const unitName = enteredUnitId === item.enteredUnitId ? item.enteredUnitName : item.baseUnitName;
  const factor = isBase ? 1 : item.conversionFactorSnapshot ?? 1;
  const scanFactor = isBase ? 1 : enteredUnitId === item.enteredUnitId ? item.conversionFactorSnapshot : undefined;
  const scanAllowance = getReceiptScanAllowance(item.remainingQuantity, scanFactor, baseQty);
  const scanComplete = scanAllowance !== null && scanAllowance > 0 && scanned >= scanAllowance;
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
  return <View style={[styles.card, { borderColor: theme.border, backgroundColor: theme.card }]}>
    <View style={styles.header}>
      <Pressable style={styles.headerText} accessibilityRole="button"
        accessibilityLabel={`${expanded ? 'Thu gọn' : 'Mở chi tiết'} nhận ${sku}`}
        accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)}>
        <Text style={[styles.sku, { color: theme.textSecondary }]}>{sku}</Text>
        <Text style={[styles.name, { color: theme.text }]}>{item.productName}</Text>
        <Text style={[styles.text, { color: theme.primary }]}>{expanded ? 'Thu gọn ▴' : 'Mở chi tiết ▾'}</Text>
      </Pressable>
      {!expanded && !correction && <Pressable accessibilityRole="button" accessibilityLabel={`Bỏ ${sku} khỏi phiếu nhận`}
        accessibilityState={{ disabled: busy }} disabled={busy} onPress={removeLine}
        style={({ pressed }) => [styles.removeCollapsed, { borderColor: theme.border, backgroundColor: theme.card }, (busy || pressed) && styles.inactive]}>
        <Text style={[styles.removeLabel, { color: theme.error }]}>Bỏ dòng</Text>
      </Pressable>}
      {expanded && !correction && <ScanCodeButton compact continuous label={baseQty > 0 ? `Quét đếm · ${baseQty}` : 'Quét đếm'}
        title={`Quét mã ${sku}`} status={`${scanComplete ? `Đã quét đủ ${scanned} ${unitName} cho lượt này. Camera đã dừng.` : `Đã quét: ${scanned}/${scanAllowance ?? 0} ${unitName}`} · Số lượng thực nhận sau xác nhận: ${baseQty + scanned}`}
        disabled={busy || scanAllowance === null || scanAllowance === 0}
        stopAfterScan={() => scanAllowance !== null && scanCount.current >= scanAllowance}
        onOpen={() => setScanCount(0)}
        onScan={code => {
          if (scanAllowance === null || scanCount.current >= scanAllowance) return false;
          const metadata = taskLine && taskLine.productId === item.productId && taskLine.inboundRequestItemId === item.inboundRequestItemId ? taskLine : item;
          const legacyCode = item.productId ? `${sku}-${item.productId.replace(/-/g, '')}` : null;
          if (!codesMatch(code, sku, metadata.barcodeValue, legacyCode)) return false;
          setScanCount(scanCount.current + 1);
          return true;
        }}
        confirm={{ label: scanned > 0 ? `Xác nhận ${scanned} ${unitName}` : 'Xác nhận', disabled: scanned === 0 || scanAllowance === null || scanned > scanAllowance, onPress: () => {
          if (scanAllowance === null || scanCount.current <= 0 || scanCount.current > scanAllowance) return;
          form.setValue(`lines.${index}.receivedQty`, baseQty + scanCount.current, { shouldDirty: true, shouldValidate: true });
          setScanCount(0);
        } }}
        onBeforeClose={() => scanCount.current === 0 || new Promise<boolean>(resolve => Alert.alert('Bỏ lượt quét?',
          `${scanCount.current} ${unitName} đã quét chưa được xác nhận sẽ không được cộng vào Số lượng thực nhận.`,
          [{ text: scanComplete ? 'Giữ lượt quét' : 'Quét tiếp', style: 'cancel', onPress: () => resolve(false) }, { text: 'Bỏ', style: 'destructive', onPress: () => { setScanCount(0); resolve(true); } }],
          { cancelable: true, onDismiss: () => resolve(false) }))} />}
    </View>
    {!correction && <Text style={[styles.text, { color: theme.textSecondary }]}>Còn được nhận: {`${item.remainingQuantity}\u00a0${item.baseUnitName.replace(/ /g, '\u00a0')}`}</Text>}
    {expanded && !correction && (scanAllowance === null || scanAllowance === 0) && <Text style={[styles.text, { color: theme.textSecondary }]}>
      {scanAllowance === null ? 'Kiểm tra đơn vị và số lượng đã nhập trước khi quét.' : 'Không còn đủ số lượng cho một lượt quét theo đơn vị đang chọn.'}
    </Text>}
    {expanded && <>
    {units.length > 1 && <Controller control={form.control} name={`lines.${index}.enteredUnitId`} render={({ field }) =>
      <View accessibilityRole="radiogroup" accessibilityLabel={`Đơn vị nhận ${sku}`} style={[styles.segment, { borderColor: theme.border }]}>
        {units.map(unit => { const active = field.value === unit.id; return <Pressable key={unit.id} accessibilityRole="radio" aria-checked={active}
          accessibilityState={{ disabled: busy || correction }} disabled={busy || correction}
          onPress={() => { if (active) return; field.onChange(unit.id); form.setValue(`lines.${index}.receivedQty`, Number.NaN); form.setValue(`lines.${index}.damagedQty`, 0); }}
          style={[styles.segmentItem, active && { backgroundColor: theme.primary }, (busy || correction) && styles.inactive]}>
          <Text style={[styles.segmentLabel, { color: active ? theme.onPrimary : theme.text }]}>{unit.name}</Text>
        </Pressable>; })}
      </View>} />}
    <View style={styles.quantityGroup}>
    <View style={[styles.row, styles.quantityHeadings]}>
      <View style={styles.receiveHeading}>
        <Text style={[styles.quantityLabel, styles.receiveLabel, { color: theme.text }]}>{`${correction ? 'SL thực nhận đã ghi' : 'SL thực nhận'} (${unitName})`}</Text>
        {fullQuantity !== null && <Button label="Nhận đủ" variant="outline" accessibilityLabel={`Nhận đủ ${sku}`}
          disabled={busy || rejectedQty > 0 || receivedQty === fullQuantity}
          onPress={() => form.setValue(`lines.${index}.receivedQty`, fullQuantity, { shouldDirty: true, shouldValidate: true })} />}
      </View>
      <Text style={[styles.quantityLabel, { color: theme.text }]}>{`${correction || legacy ? 'Hỏng sau khi đã nhận' : 'SL từ chối nhận'} (${unitName})`}</Text>
    </View>
    <View style={styles.row}>
      <View style={styles.cell}><Controller control={form.control} name={`lines.${index}.receivedQty`} render={({ field, fieldState }) => <TextField
        hideLabel label={`Số lượng thực nhận (${unitName})`} accessibilityLabel={`Số lượng thực nhận ${sku}`}
        value={quantityInput(field.value)} onChangeText={value => field.onChange(parseQuantity(value))} placeholder="0"
        onBlur={field.onBlur} error={fieldState.error?.message} editable={!busy && !correction} keyboardType="decimal-pad" />} /></View>
      {!correction && !legacy && <View style={styles.cell}><Controller control={form.control} name={`lines.${index}.rejectedQty`} render={({ field, fieldState }) => <TextField
        hideLabel label={`Từ chối (${unitName})`} accessibilityLabel={`Số từ chối trước nhận ${sku}`} value={quantityInput(field.value)} placeholder="0"
        onChangeText={value => field.onChange(parseQuantity(value))} onBlur={field.onBlur} error={fieldState.error?.message} editable={!busy} keyboardType="decimal-pad" />} /></View>}
      {(correction || legacy) && <View style={styles.cell}><Controller control={form.control} name={`lines.${index}.damagedQty`} render={({ field, fieldState }) => <TextField
        hideLabel label={`Hỏng (${unitName})`} accessibilityLabel={`Số hỏng ${sku}`} value={quantityInput(field.value)} placeholder="0"
        onChangeText={value => field.onChange(parseQuantity(value))} onBlur={field.onBlur} error={fieldState.error?.message} editable={!busy} keyboardType="decimal-pad" />} /></View>}
    </View>
    </View>
    <Text style={[styles.text, { color: theme.text }]}>{`Hàng đạt: ${round(Math.max(baseQty - damagedQty, 0))} · Từ chối: ${rejectedQty}${isBase ? '' : ` · Quy đổi: ${round(baseQty * factor)} ${item.baseUnitName}`}`}</Text>
    <Text style={[styles.hint, { color: theme.textSecondary }]}>{correction ? 'Hàng đã nhận được giữ nguyên; chỉ sửa phân loại.'
      : legacy ? 'Nhập số đã kiểm đếm thực tế theo đơn vị đang chọn.' : 'Từ chối: phần bên giao mang về, không vào tồn kho. Từ chối toàn bộ thì nhập 0 ở Số lượng thực nhận.'}</Text>
    {item.isLotTracked && <>
      <Controller control={form.control} name={`lines.${index}.lotNumber`} render={({ field, fieldState }) => <TextField
        label="Số lô" accessibilityLabel={`Số lô ${sku}`} value={field.value} onChangeText={field.onChange} onBlur={field.onBlur}
        error={fieldState.error?.message} editable={!busy && !correction} maxLength={101} autoCapitalize="characters"
        labelAccessory={!correction && <ScanCodeButton compact label="Quét số lô" title="Quét số lô" disabled={busy}
          onScan={code => { const lot = code.trim(); if (!lot || lot.length > 100) return false; field.onChange(lot.toUpperCase()); return true; }} />} />} />
      <View style={styles.row}>
        <View style={styles.cell}><Controller control={form.control} name={`lines.${index}.manufacturedDate`} render={({ field, fieldState }) => <TextField
          label="Ngày SX" accessibilityLabel={`Ngày sản xuất ${sku}`} placeholder="YYYY-MM-DD" value={field.value} onChangeText={field.onChange} onBlur={field.onBlur}
          error={fieldState.error?.message} editable={!busy && !correction} maxLength={10} autoCapitalize="none" />} /></View>
        <View style={styles.cell}><Controller control={form.control} name={`lines.${index}.expiryDate`} render={({ field, fieldState }) => <TextField
          label="Hạn dùng" accessibilityLabel={`Hạn sử dụng ${sku}`} placeholder="YYYY-MM-DD" value={field.value} onChangeText={field.onChange} onBlur={field.onBlur}
          error={fieldState.error?.message} editable={!busy && !correction} maxLength={10} autoCapitalize="none" />} /></View>
      </View>
    </>}
    <Controller control={form.control} name={`lines.${index}.exceptionReason`} render={({ field, fieldState }) => <TextField
      label={correction || legacy ? 'Tình trạng hàng hỏng' : 'Lý do từ chối nhận'} accessibilityLabel={`Tình trạng hàng ${sku}`} placeholder="Móp, rách bao bì, sai quy cách… (nếu có)"
      value={field.value} onChangeText={field.onChange} onBlur={field.onBlur} error={fieldState.error?.message} editable={!busy} multiline maxLength={501} />} />
    {!correction && <Button label="Bỏ dòng này" accessibilityLabel={`Bỏ nhận ${sku} lần này`} variant="ghost" disabled={busy} onPress={removeLine} />}
    </>}
  </View>;
});
const styles = StyleSheet.create({
  card: { padding: 16, borderWidth: 1, borderRadius: Radius.lg, gap: 12 },
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 12 },
  headerText: { flexBasis: 160, flexGrow: 1, minWidth: 0, gap: 2, minHeight: 48 },
  removeCollapsed: { minWidth: 72, minHeight: 44, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: Radius.md },
  removeLabel: { fontFamily: FontFamily.medium, fontSize: 13, lineHeight: 18 },
  sku: { fontFamily: FontFamily.semibold, fontSize: 12, lineHeight: 16, letterSpacing: 0.5 },
  name: { fontFamily: FontFamily.semibold, fontSize: 16, lineHeight: 22 },
  text: { fontFamily: FontFamily.regular, fontSize: 13, lineHeight: 18 },
  segment: { flexDirection: 'row', borderWidth: 1, borderRadius: Radius.md, padding: 3, gap: 3 },
  segmentItem: { flex: 1, minHeight: 48, paddingVertical: 8, alignItems: 'center', justifyContent: 'center', borderRadius: Radius.base },
  segmentLabel: { fontFamily: FontFamily.semibold, fontSize: 14, lineHeight: 20 },
  inactive: { opacity: 0.5 },
  row: { flexDirection: 'row', gap: 12 },
  quantityGroup: { gap: 6 },
  quantityHeadings: { alignItems: 'flex-end' },
  receiveHeading: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  receiveLabel: { flexBasis: 96 },
  quantityLabel: { flex: 1, fontFamily: FontFamily.semibold, fontSize: 13, lineHeight: 19 },
  cell: { flex: 1 },
  hint: { fontFamily: FontFamily.regular, fontSize: 12, lineHeight: 17, marginTop: -4 },
});
