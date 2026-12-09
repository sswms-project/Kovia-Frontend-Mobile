import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { FontFamily, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import type { TransferReceiptLine } from '../transfer-receiving.schema';

interface Props { readonly line: TransferReceiptLine; readonly lot: TransferReceiptLine['lots'][number]; readonly submitted: boolean }
export const ReceiptLotCard = memo(function ReceiptLotCard({ line, lot, submitted }: Props) {
  const theme = useTheme();
  return <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
    <Text style={[styles.heading, { color: theme.text }]}>{line.sku} · {line.productName}</Text>
    <Text style={[styles.text, { color: theme.textSecondary }]}>Lô: {lot.lotNumber ?? 'Không có'}{lot.expiryDate ? ` · HSD ${lot.expiryDate}` : ''}</Text>
    <Text style={[styles.text, { color: theme.text }]}>Đã xuất từ kho nguồn: {lot.dispatchedQuantity} {line.baseUnitName}</Text>
    {submitted ? <>
      <View style={styles.row}>
        <Metric label="Thực nhận" value={lot.initialGoodQuantity} color={theme.text} />
        <Metric label="Hỏng" value={lot.initialDamagedQuantity} color={lot.initialDamagedQuantity > 0 ? theme.error : theme.text} />
        <Metric label="Thiếu" value={lot.initialMissingQuantity} color={lot.initialMissingQuantity > 0 ? theme.error : theme.text} />
      </View>
      <Text style={[styles.text, { color: theme.textSecondary }]}>Nhận bổ sung: {lot.lateReceivedQuantity} {line.baseUnitName}</Text>
      <Text style={[styles.text, { color: theme.text }]}>Tổng thực nhận đã ghi nhận: {lot.actualGoodQuantity} {line.baseUnitName}</Text>
    </> : <Text style={[styles.text, { color: theme.textSecondary }]}>Chưa có kết quả kiểm hàng đã gửi cho lô này.</Text>}
  </View>;
});
function Metric({ label, value, color }: { readonly label: string; readonly value: number; readonly color: string }) {
  const theme = useTheme();
  return <View style={[styles.metric, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
    <Text style={[styles.label, { color: theme.textSecondary }]}>{label}</Text>
    <Text style={[styles.value, { color }]}>{value}</Text>
  </View>;
}
const styles = StyleSheet.create({ card: { borderWidth: 1, borderRadius: Radius.xl, padding: 16, gap: 12 },
  row: { flexDirection: 'row', gap: 10 }, metric: { flex: 1, minWidth: 0, padding: 12, borderWidth: 1, borderRadius: Radius.md, gap: 2 },
  label: { fontFamily: FontFamily.regular, fontSize: 12, lineHeight: 18 }, value: { fontFamily: FontFamily.bold, fontSize: 20, lineHeight: 26 },
  heading: { fontFamily: FontFamily.semibold, fontSize: 17, lineHeight: 24 }, text: { fontFamily: FontFamily.regular, fontSize: 14, lineHeight: 22 } });
