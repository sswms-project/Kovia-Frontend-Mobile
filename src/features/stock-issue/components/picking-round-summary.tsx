import { FlatList, StyleSheet, Text, View } from 'react-native';
import { AlertBanner } from '@/components/ui/alert-banner';
import { Button } from '@/components/ui/button';
import { WorkActionBar } from '@/components/work-action-bar';
import { WorkScreenHeader } from '@/components/work-screen-header';
import { useTheme } from '@/hooks/use-theme';
import { FontFamily } from '@/constants/theme';
import { formatInventoryLocation } from '@/features/inventory/inventory.labels';
import { formatQuantity } from '@/lib/number-format';
import { pickingRowKey } from '../picking-round';
import type { PickingRoundRow, StockIssueItem } from '../stock-issue.schema';

interface Props {
  readonly rows: readonly PickingRoundRow[]; readonly items: readonly StockIssueItem[]; readonly verified: readonly string[];
  readonly busy: boolean; readonly blocked: boolean; readonly pending: boolean; readonly notice: string | null;
  readonly stale: boolean; readonly onClose: () => void; readonly onEdit: (row: PickingRoundRow) => void;
  readonly onRemove: (row: PickingRoundRow) => void; readonly onConfirm: () => void; readonly onContinue: () => void;
}
export function PickingRoundSummary({ rows, items, verified, busy, blocked, pending, notice, stale, onClose, onEdit, onRemove, onConfirm, onContinue }: Props) {
  const theme = useTheme();
  const allVerified = rows.length > 0 && rows.every(row => verified.includes(pickingRowKey(row)));
  const orderedRows = [...rows].sort((left, right) => left.destinationPath.localeCompare(right.destinationPath, 'vi'));
  const remaining = (item: StockIssueItem) => Math.max(0, Math.round((item.quantity - item.pickedQuantity) * 100)
    - rows.filter(row => row.stockIssueRequestItemId === item.id).reduce((sum, row) => sum + Math.round(row.pickedQuantity * 100), 0)) / 100;
  return <View style={[styles.root, { backgroundColor: theme.background }]}>
    <WorkScreenHeader modal title="Lượt hàng đã gom" onBack={onClose} />
    <FlatList data={orderedRows} keyExtractor={pickingRowKey} contentContainerStyle={styles.content}
      ListHeaderComponent={<View style={styles.section}>
        <AlertBanner title={`${rows.length} nguồn hàng đã gom tạm · chưa ghi nhận`}
          description={`Đưa hàng tới đúng điểm chờ xuất bên dưới, kiểm tra số lượng thực tế rồi xác nhận cả lượt. Còn ${items.filter(item => remaining(item) > 0).length} dòng cần lấy sau lượt này.`} />
        {stale && <AlertBanner variant="destructive" title="Phiếu đã thay đổi · cần kiểm tra lại"
          description="Giữ nguyên số liệu để đối chiếu với quản lý. Không gửi lượt theo phiên bản cũ." />}
        {notice && <AlertBanner title={notice} />}
      </View>}
      ListEmptyComponent={<AlertBanner title="Chưa có dòng hàng trong lượt" description="Tiếp tục lấy hàng để gom nguồn tiếp theo." />}
      renderItem={({ item: row, index }) => {
        const item = items.find(value => value.id === row.stockIssueRequestItemId);
        const source = item?.pickLocations.find(value => value.inventoryStockId === row.inventoryStockId);
        const verifiedRow = verified.includes(pickingRowKey(row));
        return <View style={[styles.section, styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          {(index === 0 || orderedRows[index - 1].destinationStagingSlotId !== row.destinationStagingSlotId) &&
            <Text style={[styles.title, { color: theme.primary }]}>Điểm chờ xuất: {row.destinationPath}</Text>}
          <Text style={[styles.title, { color: theme.text }]}>{item ? `${item.sku} · ${item.productName}` : 'Dòng hàng cần đối chiếu'}</Text>
          <Text style={{ color: theme.text }}>Đã gom tạm: {formatQuantity(row.pickedQuantity / (item?.conversionFactor ?? 1))} {item?.enteredUnitName ?? 'đơn vị cơ sở'}</Text>
          {item && <Text style={{ color: theme.textSecondary }}>Đã ghi nhận trên phiếu: {formatQuantity(item.pickedQuantity / item.conversionFactor)} · Còn cần lấy sau lượt: {formatQuantity(remaining(item) / item.conversionFactor)} {item.enteredUnitName}</Text>}
          <Text style={{ color: theme.textSecondary }}>Lấy tại: {source ? formatInventoryLocation(source) : 'Nguồn không còn trong phiếu'}</Text>
          {!!source?.lotNumber && <Text style={{ color: theme.textSecondary }}>Lô: {source.lotNumber}</Text>}
          <Text style={{ color: theme.text }}>Đưa tới: {row.destinationPath}</Text>
          {!verifiedRow && <AlertBanner title="Cần quét lại vị trí và mã hàng" description="Dữ liệu nhập dở được giữ; xác minh quét không được khôi phục sau gián đoạn." />}
          <View style={styles.actions}>
            <Button label={verifiedRow ? 'Sửa / quét lại' : 'Quét xác minh lại'} variant="outline" disabled={busy || blocked || pending} onPress={() => onEdit(row)} />
            <Button label="Bỏ dòng tạm" variant="outline" disabled={busy || blocked || pending} onPress={() => onRemove(row)} />
          </View>
        </View>;
      }} />
    <WorkActionBar hint="Chỉ xác nhận sau khi đã đưa toàn bộ lượng trong lượt này tới đúng khu chờ xuất.">
      <Button label={pending ? 'Thử lại cùng lệnh' : 'Xác nhận đã đưa hàng vào khu chờ xuất'} loading={busy}
        disabled={busy || (!pending && (blocked || !allVerified))} onPress={onConfirm} />
      <Button label="Tiếp tục lấy hàng" variant="outline" disabled={busy || blocked || pending || rows.length >= 20} onPress={onContinue} />
    </WorkActionBar>
  </View>;
}
const styles = StyleSheet.create({ root: { flex: 1 }, content: { width: '100%', maxWidth: 760, alignSelf: 'center', padding: 16, gap: 16 },
  section: { gap: 12 }, card: { borderWidth: 1, padding: 16 }, title: { fontFamily: FontFamily.semibold, fontSize: 17 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 } });
