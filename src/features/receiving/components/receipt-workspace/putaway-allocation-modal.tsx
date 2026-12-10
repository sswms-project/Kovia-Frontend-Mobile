import { FormDraftStatus } from '@/components/form-draft-status';
import { WorkScreenHeader } from '@/components/work-screen-header';
import { useModalExit } from '@/hooks/use-screen-exit';
import { useCallback, useRef } from 'react';
import { ScanLine } from 'lucide-react-native';
import { Controller } from 'react-hook-form';
import { FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { AlertBanner } from '@/components/ui/alert-banner';
import { Button } from '@/components/ui/button';
import { StatusPill } from '@/components/ui/status-pill';
import { TextField } from '@/components/ui/text-field';
import { FontFamily, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatQuantity } from '@/lib/number-format';
import { formatInventoryLocation } from '@/features/inventory/inventory.labels';
import { ScanCodeButton } from '@/features/scanner/components/scan-code-button';
import type { usePutawayAllocation } from '../../hooks/use-putaway-allocation';
import type { useReceivingLocations } from '../../hooks/use-receiving-locations';
import { PUTAWAY_REASON_OPTIONS, type PutAwaySuggestions, type Receipt } from '../../receiving.schema';
import { ConfirmationModal } from './confirmation-modal';
import { LocationPicker } from './location-picker';
import { PutawayAllocationItem } from './putaway-allocation-item';
import { PutawayLocationPicker } from './putaway-location-picker';

interface Props {
  readonly state: ReturnType<typeof usePutawayAllocation>; readonly locations: ReturnType<typeof useReceivingLocations>;
  readonly receipt?: Receipt; readonly suggestions: PutAwaySuggestions | null; readonly suggesting: boolean;
  readonly suggestionError: Error | null; readonly onSuggest: () => void;
}
export function PutawayAllocationModal({ state, locations, receipt, suggestions, suggesting, suggestionError, onSuggest }: Props) {
  const theme = useTheme();
  const close = useModalExit(state.close);
  const list = useRef<FlatList<Receipt['items'][number]>>(null);
  const showReason = useCallback(() => list.current?.scrollToEnd({ animated: true }), []);
  const locked = state.frozen || state.mutation.isPending || state.draft.recovery.status !== 'ready';
  const allocation = state.allocation;
  const scanLocationCount = state.values.lines.filter(line => line.destination).length;
  const scannedLocationCount = allocation?.rows.filter(row => row.confirmed).length ?? 0;
  const nextLocation = state.values.lines.find((line, index) => line.destination && !allocation?.rows[index]?.confirmed)?.destination;
  const items = receipt?.items.filter(item => item.remainingPutAwayQuantity > 0) ?? [];
  const hasPlan = items.some(item => item.putAwayPlan.length > 0);
  const offPlan = allocation?.rows.some(row => row.offPlan);
  const renderItem = useCallback(({ item }: { item: Receipt['items'][number] }) => <PutawayAllocationItem item={item} state={state}
    suggestions={suggestions} suggesting={suggesting} onSuggest={onSuggest} onShowReason={showReason} />, [state, suggestions, suggesting, onSuggest, showReason]);
  return <Modal visible={!!state.visible} animationType="slide" onRequestClose={state.mutation.isPending ? undefined : close}>
    <SafeAreaProvider><SafeAreaView style={[styles.root, { backgroundColor: theme.background }]}>
      <WorkScreenHeader modal title="Phân bổ cất hàng" subtitle={receipt?.receiptCode} onBack={close} />
      <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <FlatList ref={list} data={items} keyExtractor={item => item.id} renderItem={renderItem} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}
          ListHeaderComponent={<View style={styles.group}>
            <FormDraftStatus state={state.draft} disabled={state.mutation.isPending} onReconcile={() => { void state.resolveDraftPending(); }} />
            {receipt && <Text style={[styles.text, { color: theme.textSecondary }]}>
              {receipt.inboundRequestCode ?? (receipt.inboundRequestId ? 'Không đọc được mã yêu cầu' : 'Nhận hàng trực tiếp')} · {receipt.warehouseName}
            </Text>}
            {hasPlan && <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <Text style={[styles.name, { color: theme.text }]}>Kế hoạch của quản lý</Text>
              {items.flatMap(item => item.putAwayPlan.map(plan => <View key={plan.id} style={[styles.planRow, { borderTopColor: theme.border }]}>
                <View style={styles.flex}>
                  <Text style={[styles.sku, { color: theme.text }]}>{item.productSKU}</Text>
                  <Text style={[styles.text, { color: theme.textSecondary }]}>{formatInventoryLocation(plan)}</Text>
                </View>
                <Text style={[styles.sku, { color: theme.text }]}>{formatQuantity(plan.quantity, 6)} {item.baseUnitName}</Text>
              </View>))}
              <Text style={[styles.text, { color: theme.textSecondary }]}>Đã điền sẵn bên dưới. Cất khác kế hoạch cần ghi lý do.</Text>
              <Button label="Làm theo kế hoạch" variant="outline" disabled={locked} onPress={state.applyPlan} />
            </View>}
            {state.layout.isError && <AlertBanner title="Chưa tải được thông tin nhãn và sức chứa" description={getApiErrorMessage(state.layout.error)}>
              <Button label="Tải lại thông tin vị trí" variant="outline" disabled={locked} onPress={() => { void state.layout.refetch(); }} />
            </AlertBanner>}
            {suggestionError && <AlertBanner title="Chưa tải được gợi ý vị trí" description={getApiErrorMessage(suggestionError)} />}
            <View style={styles.sectionHead}>
              <Text accessibilityRole="header" style={[styles.section, { color: theme.text }]}>1. Chọn vị trí cất</Text>
              <StatusPill label={`${allocation?.fullyAllocated ?? 0}/${items.length} sản phẩm`}
                tone={allocation?.fullyAllocated === items.length ? 'success' : 'neutral'} />
            </View>
          </View>}
          ListFooterComponent={<View style={styles.group}>
            <View style={styles.sectionHead}>
              <Text accessibilityRole="header" style={[styles.section, { color: theme.text }]}>2. Quét xác nhận vị trí</Text>
              <StatusPill label={`${allocation?.confirmedCount ?? 0}/${allocation?.requiredCount ?? 0} vị trí`}
                tone={!!allocation?.requiredCount && allocation.confirmedCount === allocation.requiredCount ? 'success' : 'neutral'} />
            </View>
            <View style={[styles.card, { borderColor: theme.border, backgroundColor: theme.card }]}>
              <Text style={[styles.text, { color: theme.textSecondary }]}>Cất xong vị trí nào, quét nhãn vị trí đó.</Text>
              <ScanCodeButton label="Quét mã vị trí" title="Quét vị trí vừa cất hàng" disabled={locked || !state.canViewLayout}
                locationHint={nextLocation ? `Vị trí chưa quét: ${nextLocation.displayPath}` : undefined}
                continuous status={`${state.notice ? `${state.notice}\n` : ''}Đã ghi nhận mã ${scannedLocationCount}/${scanLocationCount} dòng vị trí. Tiếp tục quét hoặc bấm Xong để quay lại phân bổ.`}
                confirm={{ label: 'Xong', onPress: () => { /* ScanCodeButton closes the camera; placement is confirmed separately. */ } }}
                renderIcon={color => <ScanLine size={18} color={color} />} onScan={code => state.scan(code)} />
              <View style={styles.codeRow}>
                <View style={styles.flex}>
                  <TextField hideLabel label="Hoặc nhập mã trên nhãn" placeholder="Hoặc nhập mã trên nhãn" value={state.scanText} onChangeText={state.setScanText}
                    editable={!locked} autoCapitalize="characters" maxLength={100} returnKeyType="done" onSubmitEditing={() => { state.scan(state.scanText); }} />
                </View>
                <Button label="Xác nhận" accessibilityLabel="Xác nhận mã vị trí" variant="outline" disabled={locked || !state.scanText.trim()}
                  onPress={() => { state.scan(state.scanText); }} />
              </View>
              {state.notice && <AlertBanner title={state.notice} />}
              <Button label={state.scanSkipped ? 'Quay lại yêu cầu quét đủ mã' : 'Không quét được mã?'} variant="ghost" disabled={locked} onPress={state.toggleSkipScan} />
              {!state.canViewLayout && <AlertBanner title="Chưa có quyền xem danh sách vị trí kho"
                description="Quản lý cần cấp quyền xem kho để chọn vị trí và quét chung như web. Bạn vẫn có thể quét riêng trên dòng đã có vị trí; BE sẽ kiểm tra mã khi xác nhận." />}
            </View>
            {state.mutation.error && <AlertBanner variant="destructive" title="Chưa xác nhận được cất hàng" description={getApiErrorMessage(state.mutation.error)} />}
            {state.frozen && <AlertBanner title="Đang giữ nguyên lần gửi để tránh ghi nhận trùng. Thử lại cùng thao tác hoặc đóng để tải lại phiếu và kiểm tra kết quả." />}
            {(state.scanSkipped || offPlan || allocation?.needsReason || !!state.values.overrideReason || !!state.values.overrideReasonCode) && <View style={[styles.card, { borderColor: theme.border, backgroundColor: theme.card }]}>
              <AlertBanner title={offPlan ? 'Bạn đang cất khác kế hoạch của quản lý' : 'Cần bổ sung lý do cất hàng'}
                description="Chọn nhóm lý do hoặc nhập mô tả bên dưới trước khi xác nhận." />
              <Text style={[styles.name, { color: theme.text }]}>Lý do không quét được mã hoặc cất khác kế hoạch</Text>
              <Controller control={state.form.control} name="overrideReasonCode" render={({ field }) => <View style={styles.reasons}>
                {PUTAWAY_REASON_OPTIONS.map(option => <Pressable key={option.code} accessibilityRole="radio" accessibilityLabel={option.label}
                  accessibilityState={{ checked: field.value === option.code, disabled: locked }} disabled={locked}
                  onPress={() => field.onChange(field.value === option.code ? '' : option.code)}
                  style={[styles.reason, { borderColor: field.value === option.code ? theme.primary : theme.border,
                    backgroundColor: field.value === option.code ? theme.backgroundElement : theme.card }]}>
                  <Text style={[styles.text, { color: theme.text }]}>{option.label}</Text>
                </Pressable>)}
              </View>} />
              <Controller control={state.form.control} name="overrideReason" render={({ field, fieldState }) => <TextField
                label="Mô tả lý do" value={field.value} onChangeText={field.onChange} onBlur={field.onBlur}
                editable={!locked} multiline maxLength={500} error={fieldState.error?.message}
                hint={state.values.overrideReasonCode && state.values.overrideReasonCode !== 'Other'
                  ? 'Mô tả bổ sung không bắt buộc, tối đa 500 ký tự.' : 'Ít nhất 5 ký tự khi chưa chọn nhóm hoặc chọn Lý do khác.'} />} />
            </View>}
          </View>} />
        <View style={[styles.footer, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text accessibilityLiveRegion="polite" style={[styles.text, { color: theme.textSecondary }]}>Phân bổ {allocation?.fullyAllocated ?? 0}/{items.length} sản phẩm · Quét mã {allocation?.confirmedCount ?? 0}/{allocation?.requiredCount ?? 0}</Text>
          {allocation?.needsReason && !allocation.reasonValid && <Button label="Bổ sung lý do để tiếp tục" variant="outline" disabled={locked} onPress={showReason} />}
          <Button label={state.frozen ? 'Thử lại cùng lần cất hàng' : 'Kiểm tra và xác nhận cất hàng'} loading={state.mutation.isPending}
            disabled={!state.frozen && !allocation?.valid} onPress={() => { if (state.frozen) void state.confirm(); else void state.prepare(); }} />
        </View>
      </KeyboardAvoidingView>
      {state.canViewLayout ? <PutawayLocationPicker state={state} receivingSlotId={receipt?.receivingSlotId} />
        : <LocationPicker state={locations} title="Chọn vị trí cho phân bổ này" excludedId={receipt?.receivingSlotId} onChoose={state.chooseLocation} />}
      <ConfirmationModal visible={!!state.review && !state.frozen} title="Xác nhận đã cất hàng thực tế?"
        description={`Ghi nhận ${state.review?.body.lines.length ?? 0} phân bổ của phiếu ${receipt?.receiptCode ?? ''}. Chỉ xác nhận sau khi hàng đã được chuyển tới đúng vị trí. Tổng tồn kho không thay đổi.`}
        busy={state.mutation.isPending} error={state.mutation.error} onConfirm={() => { void state.confirm(); }} onCancel={state.cancelReview} />
      <ConfirmationModal visible={state.discard} title="Bỏ phân bổ chưa xác nhận?" description="Các thay đổi chưa gửi sẽ bị bỏ."
        busy={state.mutation.isPending} onConfirm={state.discardChanges} onCancel={state.cancelDiscard} />
    </SafeAreaView></SafeAreaProvider>
  </Modal>;
}
const styles = StyleSheet.create({ root: { flex: 1 }, content: { width: '100%', maxWidth: 640, alignSelf: 'center', padding: 20, gap: 16 },
  group: { gap: 14 }, card: { borderWidth: 1, borderRadius: Radius.xl, padding: 16, gap: 12 },
  flex: { flex: 1 }, section: { flexShrink: 1, fontFamily: FontFamily.semibold, fontSize: 18, lineHeight: 26 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  planRow: { flexDirection: 'row', alignItems: 'center', gap: 12, borderTopWidth: 1, paddingTop: 10 },
  sku: { fontFamily: FontFamily.semibold, fontSize: 13, lineHeight: 20 }, codeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { fontFamily: FontFamily.semibold, fontSize: 16, lineHeight: 24 }, text: { fontFamily: FontFamily.regular, fontSize: 13, lineHeight: 20 },
  footer: { borderTopWidth: 1, paddingHorizontal: 20, paddingVertical: 12, gap: 10, width: '100%', maxWidth: 640, alignSelf: 'center' },
  reasons: { gap: 8 }, reason: { minHeight: 48, justifyContent: 'center', borderWidth: 1, borderRadius: Radius.md, padding: 12 } });
