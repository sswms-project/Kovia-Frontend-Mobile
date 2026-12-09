import { ChevronDown, ChevronUp, MapPin } from 'lucide-react-native';
import { memo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { FontFamily, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { formatInventoryLocation } from '@/features/inventory/inventory.labels';
import { StatusPill } from '@/components/ui/status-pill';

import type { InventoryStock } from '../../inventory-lookup.schema';

interface StockCardProps { readonly stock: InventoryStock; readonly hideProduct?: boolean }
const labels: Record<string, string> = { Good: 'Đạt', Damaged: 'Hư hỏng', Quarantine: 'Cách ly', Available: 'Khả dụng',
  InspectionHold: 'Chờ kiểm hàng', DamageHold: 'Tạm giữ hàng hỏng', Active: 'Đang hoạt động', Blocked: 'Tạm khóa', Expired: 'Hết hạn' };
export const StockCard = memo(function StockCard({ stock, hideProduct = false }: StockCardProps) {
  const theme = useTheme();
  const [expanded, setExpanded] = useState(false);
  const unit = stock.unitName || 'chưa có đơn vị';
  const location = formatInventoryLocation(stock);
  return <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
    {!hideProduct && <View style={styles.product}>
      <Text style={[styles.name, { color: theme.text }]}>{stock.productName}</Text>
      <Text style={[styles.sku, { color: theme.textSecondary }]}>{stock.sku}</Text>
    </View>}
    <View style={styles.location}>
      <MapPin size={18} color={theme.primary} />
      <Text style={[styles.locationText, { color: theme.text }]}>{location}</Text>
    </View>
    <View style={[styles.balance, { backgroundColor: theme.muted }]}>
      <Text style={[styles.caption, { color: theme.textSecondary }]}>Khả dụng</Text>
      <Text style={[styles.available, { color: stock.availableQuantity > 0 ? theme.primary : theme.textSecondary }]}>
        {stock.availableQuantity.toLocaleString('vi-VN')} <Text style={styles.unit}>{unit}</Text>
      </Text>
    </View>
    <View style={styles.quantities}>
      <Text style={[styles.text, { color: theme.textSecondary }]}>Hiện có: {stock.quantityOnHand.toLocaleString('vi-VN')} {unit}</Text>
      <Text style={[styles.text, { color: theme.textSecondary }]}>Giữ chỗ: {stock.reservedQuantity.toLocaleString('vi-VN')} {unit}</Text>
      {stock.holdQuantity !== 0 && <Text style={[styles.text, { color: theme.warning }]}>Tạm giữ: {stock.holdQuantity.toLocaleString('vi-VN')} {unit}</Text>}
    </View>
    <View style={styles.quantities}>
      <StatusPill label={labels[stock.qualityStatus] ?? stock.qualityStatus} tone={stock.qualityStatus === 'Good' ? 'neutral' : 'warning'} />
      <StatusPill label={labels[stock.eligibilityStatus] ?? stock.eligibilityStatus} tone={stock.eligibilityStatus === 'Available' ? 'success' : 'warning'} />
      {stock.lotStatus && stock.lotStatus !== 'Active' && <StatusPill label={labels[stock.lotStatus] ?? stock.lotStatus}
        tone={stock.lotStatus === 'Expired' ? 'danger' : 'warning'} />}
    </View>
    {!!stock.lotNumber && <Text style={[styles.text, { color: theme.textSecondary }]}>Lô: {stock.lotNumber}</Text>}
    {!!stock.expiryDate && <Text style={[styles.text, { color: stock.lotStatus === 'Expired' ? theme.error : theme.textSecondary }]}>Hạn dùng: {stock.expiryDate}</Text>}
    <Pressable accessibilityRole="button" accessibilityLabel={`${expanded ? 'Thu gọn' : 'Xem chi tiết'} tồn kho ${stock.sku} tại ${location}`}
      accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)}
      style={[styles.disclosure, { borderTopColor: theme.border }]}>
      <Text style={[styles.caption, { color: theme.primary }]}>{expanded ? 'Thu gọn' : 'Chi tiết'}</Text>
      {expanded ? <ChevronUp size={18} color={theme.primary} /> : <ChevronDown size={18} color={theme.primary} />}
    </Pressable>
    {expanded && <View style={styles.product}>
      <Text style={[styles.text, { color: theme.textSecondary }]}>Chất lượng: {labels[stock.qualityStatus] ?? stock.qualityStatus}</Text>
      <Text style={[styles.text, { color: theme.textSecondary }]}>Điều kiện: {labels[stock.eligibilityStatus] ?? stock.eligibilityStatus}</Text>
      {!!stock.manufacturedDate && <Text style={[styles.text, { color: theme.textSecondary }]}>Ngày sản xuất: {stock.manufacturedDate}</Text>}
    </View>}
  </View>;
});

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: Radius.xl, padding: 16, gap: 12 },
  product: { gap: 4 }, location: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  locationText: { flex: 1, fontFamily: FontFamily.semibold, fontSize: 15, lineHeight: 22 },
  balance: { padding: 12, borderRadius: Radius.lg, gap: 4 }, caption: { fontFamily: FontFamily.medium, fontSize: 13, lineHeight: 20 },
  sku: { fontFamily: FontFamily.mono, fontSize: 12, lineHeight: 18 }, name: { fontFamily: FontFamily.semibold, fontSize: 16, lineHeight: 24 },
  text: { fontFamily: FontFamily.regular, fontSize: 14, lineHeight: 21 },
  available: { fontFamily: FontFamily.bold, fontSize: 30, lineHeight: 38 }, unit: { fontFamily: FontFamily.medium, fontSize: 16 },
  quantities: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, columnGap: 16 },
  disclosure: { minHeight: 44, borderTopWidth: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
});
