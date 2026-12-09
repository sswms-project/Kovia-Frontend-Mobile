import { router } from 'expo-router';
import { RefreshCw } from 'lucide-react-native';
import { useCallback } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppHeader } from '@/components/app-header';
import { AlertBanner } from '@/components/ui/alert-banner';
import { Button } from '@/components/ui/button';
import { SelectionField } from '@/components/ui/selection-field';
import { FontFamily, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import { BarcodeCamera, LookupForm, StockCard } from '../components/inventory-results';
import { useInventoryLookup } from '../hooks/use-inventory-lookup';
import { inventoryTimestamp } from '../inventory-lookup';
import type { BarcodeMatch, InventoryStock, LookupInput } from '../inventory-lookup.schema';

export function InventoryLookupScreen({ scanner = false, initialInput }: { readonly scanner?: boolean; readonly initialInput?: LookupInput }) {
  const state = useInventoryLookup(initialInput, scanner);
  const theme = useTheme();
  const select = state.select;
  const productId = state.resolved?.type === 'Product' ? state.resolved.id : undefined;
  const renderRow = useCallback(({ item }: { item: InventoryStock | BarcodeMatch }) => 'type' in item
    ? <Button label={`${item.type === 'Product' ? 'Sản phẩm' : item.type === 'Zone' ? 'Khu vực' : item.type === 'Rack' ? 'Kệ' : 'Ô'} · ${item.displayPath} · ${item.name}`} variant="outline" onPress={() => select(item)} />
    : <StockCard stock={item} hideProduct={!!productId && item.productId === productId} />, [productId, select]);
  if (!state.canView) return <SafeAreaView style={[styles.root, { backgroundColor: theme.background }]}>
    <View style={styles.content}>
      <AlertBanner title={!state.access.validated ? 'Đang chờ xác minh kho và quyền truy cập.'
        : !state.access.warehouse ? 'Chọn kho đang hoạt động được giao để tra cứu.' : 'Bạn không có quyền truy cập nội dung này.'}
        description={state.access.selection.notice ?? undefined} />
      <Button label="Chọn kho làm việc" onPress={() => router.navigate('/')} />
      <Button label="Tải lại quyền truy cập" variant="outline" loading={state.access.profile.isFetching}
        onPress={() => { void state.access.refresh(); }} />
    </View>
  </SafeAreaView>;
  const ready = !state.request || !!state.resolved;
  const rows: (InventoryStock | BarcodeMatch)[] = ready && state.inventory.isSuccess ? state.inventory.data.items
    : state.request && state.lookup.isSuccess && !state.resolved ? state.lookup.data.matches : [];
  const pages = Math.max(1, Math.ceil((state.inventory.data?.totalCount ?? 0) / 20));
  return <SafeAreaView edges={['top']} style={[styles.root, { backgroundColor: theme.background }]}>
    <AppHeader title={scanner ? 'Quét & tra cứu' : 'Tồn kho'} />
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <FlatList data={rows} extraData={productId} keyExtractor={(item) => `${'type' in item ? item.type : 'Stock'}:${item.id}`} renderItem={renderRow}
        contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled"
        ListHeaderComponent={<View style={styles.header}>
          <SelectionField label="Kho làm việc" value={state.access.warehouse?.id ?? ''}
            options={(state.access.snapshot?.warehouses ?? []).map((warehouse) => ({ value: warehouse.id, label: warehouse.warehouseName, description: warehouse.warehouseCode }))}
            disabled={state.access.selection.transitioning} onChange={(id) => { void state.access.choose(id); }} />
          <LookupForm key={state.request?.attempt ?? 0} form={state.form} lastCode={state.request?.input.code} busy={!!state.request && state.lookup.isFetching}
            onSearch={() => { void state.search(); }} onCamera={() => { void state.openCamera(); }} onClear={state.clear} />
          {state.cameraError && <AlertBanner title={state.cameraError} />}
          {!!state.request && state.lookup.isFetching && <ActivityIndicator accessibilityLabel="Đang tra mã" color={theme.primary} />}
          {!!state.request && state.lookup.isError && <>
            <AlertBanner variant="destructive" title={state.lookup.error.message} />
            <Button label="Thử tra mã lại" variant="outline" onPress={() => { void state.lookup.refetch(); }} />
          </>}
          {!!state.request && state.lookup.isSuccess && !state.resolved && <>
            <AlertBanner title={state.lookup.data.totalCount === 0 ? (state.request.input.kind === 'Auto'
              ? 'Không tìm thấy sản phẩm hoặc vị trí khớp mã trong kho đang chọn.'
              : state.request.input.kind === 'Product' ? 'Không tìm thấy sản phẩm khớp mã trong kho đang chọn.' : 'Không tìm thấy vị trí khớp mã trong kho đang chọn.')
              : `Có ${state.lookup.data.totalCount} kết quả. Chọn đúng sản phẩm hoặc vị trí.`}
              description={state.lookup.data.totalCount > 50 ? 'Chỉ hiển thị 50 kết quả. Nhập mã đầy đủ hơn để thu hẹp.' : undefined} />
            {state.lookup.data.totalCount === 0 && state.request.input.kind !== 'Auto' && !/^KOVIA:LOC:/i.test(state.request.input.code) &&
              <Button label={state.request.input.kind === 'Product' ? 'Tìm vị trí' : 'Tìm sản phẩm'}
                variant="outline" onPress={state.retryOtherKind} />}
          </>}
          {state.resolved && <View style={[styles.result, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.caption, { color: theme.textSecondary }]}>{productId ? 'SẢN PHẨM' : state.resolved.type === 'Zone' ? 'KHU VỰC' : state.resolved.type === 'Rack' ? 'KỆ HÀNG' : 'Ô LƯU TRỮ'}</Text>
            <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{state.resolved.name}</Text>
            <Text style={[styles.text, { color: theme.textSecondary }]}>{state.resolved.displayPath}</Text>
          </View>}
          {ready && <View style={styles.resultHeading}>
            <View style={styles.headingCopy}>
              <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>{productId ? 'Tồn kho theo vị trí' : state.resolved ? 'Hàng hóa tại vị trí' : 'Hàng hóa tại kho'}</Text>
              {state.inventory.isSuccess && <Text style={[styles.caption, { color: theme.textSecondary }]}>{state.inventory.data.totalCount} dòng tồn</Text>}
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Tải lại tồn kho" disabled={state.inventory.isFetching}
              accessibilityState={{ disabled: state.inventory.isFetching, busy: state.inventory.isFetching }}
              onPress={() => { void state.inventory.refetch(); }} style={[styles.refresh, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <RefreshCw size={20} color={theme.primary} />
            </Pressable>
          </View>}
          {ready && state.inventory.isSuccess && <Text style={[styles.timestamp, { color: theme.textSecondary }]}>Cập nhật: {inventoryTimestamp(state.inventory.data.snapshotAt)}</Text>}
          {ready && state.inventory.isFetching && <ActivityIndicator accessibilityLabel="Đang tải tồn kho" color={theme.primary} />}
          {ready && state.inventory.isError && <AlertBanner variant="destructive" title={state.inventory.error.message}
            description="Chưa thể tải dữ liệu mới. Vui lòng kiểm tra thời điểm cập nhật và thử lại." />}
        </View>}
        ListEmptyComponent={<View style={styles.empty}>
          {ready && state.inventory.isSuccess && !state.inventory.isFetching && <Text style={[styles.text, { color: theme.textSecondary }]}>
            {state.resolved && !productId ? 'Vị trí đã tìm thấy nhưng chưa có dòng tồn phù hợp.' : 'Không có dòng tồn phù hợp trong kho đang chọn.'}
          </Text>}
        </View>}
        ListFooterComponent={ready && state.inventory.isSuccess && pages > 1 ? <View style={styles.footer}>
          <Button label="Trang trước" variant="outline" disabled={state.pageNumber <= 1 || state.inventory.isFetching}
            onPress={() => state.setPageNumber((page) => page - 1)} />
          <Text style={[styles.text, { color: theme.text }]}>Trang {state.pageNumber}/{pages}</Text>
          <Button label="Trang sau" variant="outline" disabled={state.pageNumber >= pages || state.inventory.isFetching}
            onPress={() => state.setPageNumber((page) => page + 1)} />
        </View> : undefined} />
    </KeyboardAvoidingView>
    <BarcodeCamera visible={state.cameraVisible} onScan={state.onScan} onClose={state.closeCamera} onFailure={state.failCamera}
      kind={state.kind} onKindChange={kind => state.form.setValue('kind', kind)} warehouseName={state.access.warehouse?.warehouseName} />
  </SafeAreaView>;
}
const styles = StyleSheet.create({ root: { flex: 1 }, content: { padding: 16, gap: 12, paddingBottom: 32 },
  header: { gap: 12 }, title: { fontFamily: FontFamily.semibold, fontSize: 20, lineHeight: 28 },
  result: { padding: 16, borderRadius: Radius.xl, borderWidth: 1, gap: 6 },
  caption: { fontFamily: FontFamily.medium, fontSize: 12, lineHeight: 18 }, timestamp: { fontFamily: FontFamily.regular, fontSize: 11, lineHeight: 16 },
  resultHeading: { flexDirection: 'row', alignItems: 'center', gap: 12 }, headingCopy: { flex: 1, gap: 2 },
  sectionTitle: { fontFamily: FontFamily.semibold, fontSize: 16, lineHeight: 24 },
  refresh: { width: 44, height: 44, borderWidth: 1, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
  text: { fontFamily: FontFamily.regular, fontSize: 14, lineHeight: 21 }, empty: { gap: 12 },
  footer: { gap: 10, marginTop: 16, alignItems: 'stretch' } });
