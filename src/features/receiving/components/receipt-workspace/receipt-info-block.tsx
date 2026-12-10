import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { FontFamily, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import type { Receipt, ReceivingTask } from '../../receiving.schema';

interface ReceiptInfoBlockProps {
  readonly task?: ReceivingTask | null;
  readonly receipt?: Receipt;
  /** The receipt code field, which belongs to the owning form. */
  readonly children: ReactNode;
}

/** The same block as the web receiving dialog: receipt code, request, supplier and warehouse. */
export function ReceiptInfoBlock({ task, receipt, children }: ReceiptInfoBlockProps) {
  const theme = useTheme();
  const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' — ');
  const rows = [
    ['Mã yêu cầu', task?.inboundRequestCode ?? receipt?.inboundRequestCode],
    ['Nhà cung cấp / nguồn hàng', join(task?.supplierCode ?? receipt?.supplierCode,
      task?.supplierName || task?.sourceName || receipt?.supplierName || receipt?.sourceName)],
    ['Kho nhận', join(task?.warehouseCode ?? receipt?.warehouseCode, task?.warehouseName ?? receipt?.warehouseName)],
  ] as const;
  return <View style={[styles.block, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
    {children}
    {rows.map(([label, value]) => <View key={label}>
      <Text style={[styles.label, { color: theme.textSecondary }]}>{label}</Text>
      <Text selectable style={[styles.value, { color: theme.text }]}>{value || '—'}</Text>
    </View>)}
  </View>;
}

const styles = StyleSheet.create({
  block: { gap: 12, padding: 14, borderWidth: 1, borderRadius: Radius.lg },
  label: { fontFamily: FontFamily.regular, fontSize: 12, lineHeight: 18 },
  value: { fontFamily: FontFamily.semibold, fontSize: 15, lineHeight: 22 },
});
