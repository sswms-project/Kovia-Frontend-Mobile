import { WorkScreenHeader } from '@/components/work-screen-header';
import { useModalExit } from '@/hooks/use-screen-exit';
import { Save, Send } from 'lucide-react-native';
import { useCallback } from 'react';
import { Controller, useWatch } from 'react-hook-form';
import { FlatList, KeyboardAvoidingView, Modal, Platform, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { AlertBanner } from '@/components/ui/alert-banner';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/text-field';
import { FontFamily, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { ApiError } from '@/lib/api';
import { getApiErrorMessage } from '@/lib/api-error';

import type { useReceiptEditor } from '../../hooks/use-receipt-editor';
import type { Receipt } from '../../receiving.schema';
import { receivingStagingLabel } from '../../receiving';
import { ConfirmationModal } from './confirmation-modal';
import { ReceiptLineFields, type ReceiptEditorLine } from './receipt-line-fields';
import { LocationPicker } from './location-picker';
import { ReceiptInfoBlock } from './receipt-info-block';
import { ReceiveQuickActions } from './receive-quick-actions';
import { DocumentEvidencePanel } from './document-evidence-panel';
import { RefusalEvidencePanel } from './refusal-evidence-panel';
import type { useReceivingLocations } from '../../hooks/use-receiving-locations';
import type { useDocumentEvidence } from '../../hooks/use-document-evidence';
import type { useRefusalEvidence } from '../../hooks/use-refusal-evidence';

interface ReceiptEditorModalProps {
  readonly state: ReturnType<typeof useReceiptEditor>; readonly receipt?: Receipt;
  readonly locations: ReturnType<typeof useReceivingLocations>;
  readonly documents: ReturnType<typeof useDocumentEvidence>;
  readonly refusal: ReturnType<typeof useRefusalEvidence>;
  readonly canSubmit: boolean;
}
export function ReceiptEditorModal({ state, receipt, locations, documents, refusal, canSubmit }: ReceiptEditorModalProps) {
  const theme = useTheme();
  const close = useModalExit(state.close);
  const sending = state.mutation.isPending || documents.busy || refusal.busy;
  const restoring = state.draftRecovery.status !== 'ready';
  const busy = sending || state.frozen || restoring;
  const correction = state.target?.correction === true;
  const values = useWatch({ control: state.form.control, name: 'lines' });
  const hasReceived = values?.some(line => (line.receivedQty ?? 0) > 0) ?? false;
  const hasRefused = values?.some(line => (line.rejectedQty ?? 0) > 0) ?? false;
  const readyToSubmit = canSubmit && !sending && (!hasReceived || correction ||
    (!!locations.selected && !locations.query.isFetching && !locations.query.isError)) &&
    (!hasRefused || correction || (refusal.acknowledged && refusal.files.length > 0));
  const taskLines = state.target?.task?.lines;
  const receiptLines: ReceiptEditorLine[] = receipt?.items.flatMap(item => item.inboundRequestItemId ? [{
    productId: item.productId, inboundRequestItemId: item.inboundRequestItemId, productSKU: item.productSKU, productName: item.productName,
    baseUnitId: item.baseUnitId, baseUnitName: item.baseUnitName, enteredUnitId: item.baseUnitId, enteredUnitName: item.baseUnitName,
    isLotTracked: !!item.lotId, remainingQuantity: item.orderedQuantity,
  }] : []) ?? [];
  const lines = [...(taskLines ?? []), ...receiptLines.filter(item => !taskLines?.some(line => line.inboundRequestItemId === item.inboundRequestItemId))];
  const renderItem = useCallback(({ item }: { item: ReceiptEditorLine }) => {
    const index = state.fields.fields.findIndex(value => value.inboundRequestItemId === item.inboundRequestItemId);
    return index < 0 ? correction ? null : <Button label={`Chọn nhận ${item.productSKU} · ${item.productName}`}
      disabled={busy} variant="outline" onPress={() => state.addLine(item.inboundRequestItemId)} />
      : <ReceiptLineFields form={state.form} index={index} item={item} correction={correction} legacy={receipt?.receivingFlowVersion === 0} busy={busy}
        taskLine={taskLines?.find(line => line.inboundRequestItemId === item.inboundRequestItemId)}
        onRemove={() => state.fields.remove(index)} />;
  }, [state, correction, busy, receipt?.receivingFlowVersion, taskLines]);
  const conflict = state.mutation.error instanceof ApiError && state.mutation.error.statusCode === 409;
  const blocked = !canSubmit || correction || sending ? null
    : hasReceived && !locations.selected ? 'Chọn vị trí tại khu chờ cất hàng trước khi gửi duyệt.'
    : hasRefused && (!refusal.acknowledged || !refusal.files.length) ? 'Thêm ảnh và xác nhận hàng từ chối trước khi gửi duyệt.' : null;
  const task = state.target?.task;
  const heading = correction ? 'Sửa phân loại kiểm hàng' : state.target?.receiptId ? 'Sửa phiếu nháp'
    : `Nhận hàng ${task?.inboundRequestCode ?? ''}`;
  return <Modal visible={!!state.target} animationType="slide" onRequestClose={sending ? undefined : close}>
    <SafeAreaProvider><SafeAreaView style={[styles.root, { backgroundColor: theme.background }]}>
      <WorkScreenHeader modal title="Lập phiếu thực nhận" onBack={close} />
      <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <FlatList data={lines} keyExtractor={item => item.inboundRequestItemId} renderItem={renderItem}
          contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled"
          ListHeaderComponent={<View style={styles.group}>
            <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{heading}</Text>
            <Text style={{ color: theme.textSecondary }}>{correction ? 'Giữ nguyên số hàng đã nhận. Phân loại mới chỉ có hiệu lực sau khi gửi lại và được duyệt.'
              : 'Kiểm trước nhận: ghi riêng phần chấp nhận và phần từ chối bên giao giữ/mang về. Phần từ chối không vào tồn.'}</Text>
            {restoring && <AlertBanner title={state.draftRecovery.status === 'pending' ? 'Cần đối soát thao tác trước' : 'Kiểm tra dữ liệu nhập dở'}
              description={state.draftRecovery.message}>
              {state.draftRecovery.status === 'pending' ? <Button label="Đối soát với máy chủ" loading={sending} disabled={sending || state.frozen}
                onPress={() => { void state.resolveDraftPending(); }} /> : state.draftRecovery.status !== 'checking' && <Button label="Kiểm tra lại bản nháp" variant="outline" disabled={sending || state.frozen}
                onPress={state.retryDraftRecovery} />}
            </AlertBanner>}
            {!correction && <View pointerEvents={busy ? 'none' : 'auto'} style={styles.footer}>
              <Text style={[styles.sectionTitle, { color: theme.text }]}>Vị trí tại khu chờ cất hàng</Text>
              <Text style={{ color: theme.textSecondary }}>Chọn nơi hàng đang đặt. Hàng được ghi nhận ở trạng thái chờ kiểm duyệt, sau đó mới cất vào vị trí lưu trữ.</Text>
              <Button label={locations.selected ? receivingStagingLabel(locations.selected.displayPath) : 'Chọn vị trí nhận hàng'} variant="outline"
                accessibilityLabel="Chọn vị trí thực tế nhận" disabled={busy} loading={locations.query.isFetching} onPress={locations.open} />
              {locations.query.isError && <AlertBanner title="Chưa tải được vị trí nhận hàng" description={getApiErrorMessage(locations.query.error)}>
                <Button label="Tải lại vị trí" variant="outline" disabled={busy} onPress={() => { void locations.query.refetch(); }} />
              </AlertBanner>}
            </View>}
            <ReceiptInfoBlock task={task} receipt={receipt}>
              <Controller control={state.form.control} name="receiptCode" render={({ field, fieldState }) => <TextField
                label="Mã phiếu nhận *" value={field.value} onChangeText={value => { state.markCodeEdited(); field.onChange(value); }} onBlur={field.onBlur}
                hint={state.target?.receiptId ? undefined : state.codeSuggestion.isFetching ? 'Đang gợi ý mã phiếu…' : 'Mã được gợi ý, có thể chỉnh sửa.'}
                error={fieldState.error?.message} editable={!busy && !correction} autoCapitalize="characters" maxLength={101} />} />
              {!state.target?.receiptId && state.codeSuggestion.isError && <>
                <AlertBanner title="Chưa tải được mã gợi ý. Bạn có thể nhập mã phiếu thủ công."
                  description={getApiErrorMessage(state.codeSuggestion.error)} />
                <Button label="Tải lại mã gợi ý" variant="outline" disabled={busy} onPress={() => { void state.codeSuggestion.refetch(); }} />
              </>}
            </ReceiptInfoBlock>
            {!correction && !state.target?.receiptId && task && <ReceiveQuickActions key={task.inboundRequestId} task={task} form={state.form} disabled={busy} />}
          </View>}
          ListFooterComponent={<View style={styles.footer}>
            {!correction && canSubmit && <View pointerEvents={busy ? 'none' : 'auto'} style={styles.footer}>
                <View style={[styles.card, { borderColor: theme.border, backgroundColor: theme.card }]}>
                  <Text style={[styles.sectionTitle, { color: theme.text }]}>Ảnh phiếu giao hàng (không bắt buộc)</Text>
                  <DocumentEvidencePanel state={documents} />
                </View>
                {hasRefused && <><Text style={[styles.sectionTitle, { color: theme.text }]}>Bằng chứng hàng từ chối</Text><RefusalEvidencePanel state={refusal} /></>}
            </View>}
            {blocked && <Text style={{ color: theme.textSecondary }}>{blocked}</Text>}
            {!canSubmit && <AlertBanner title="Bạn chưa có quyền gửi duyệt phiếu nhập. Bạn có thể lưu nháp; quản lý cần cấp quyền gửi duyệt để tiếp tục." />}
            {state.savedNotice && <AlertBanner title={state.savedNotice} />}
            {state.frozen && state.mutation.isError && <AlertBanner title="Nội dung đang được giữ nguyên để tránh gửi trùng."
              description="Thử lại cùng thao tác hoặc đóng form để tải lại phiếu và kiểm tra kết quả trên máy chủ trước khi sửa tiếp." />}
            {state.form.formState.errors.lines && <AlertBanner variant="destructive" title={state.form.formState.errors.lines.message ?? 'Dữ liệu chưa hợp lệ. Vui lòng kiểm tra các dòng hàng.'} />}
            {state.mutation.error && <AlertBanner variant="destructive" title="Chưa lưu được phiếu" description={getApiErrorMessage(state.mutation.error)} />}
            {conflict && <AlertBanner title="Đóng form, tải lại phiếu và kiểm tra phiên bản mới trước khi sửa tiếp." />}
            <View style={[styles.actions, { borderTopColor: theme.border }]}>
              {canSubmit && <Button label={state.frozen && state.mutation.variables?.submission ? 'Thử lại lưu và gửi duyệt' : 'Lưu và gửi duyệt'} loading={sending}
                renderIcon={color => <Send size={18} color={color} />}
                disabled={restoring || conflict || !readyToSubmit || (state.frozen && !state.mutation.variables?.submission)} onPress={() => { void state.save({
                  receivingSlotId: correction ? receipt?.receivingSlotId ?? null : hasReceived ? locations.selected?.id ?? null : null,
                  ...(!correction && hasRefused ? { refusedGoodsHandedBack: true, refusalEvidenceIds: refusal.files.map(file => file.id) } : {}),
                  ...(!correction && documents.files.length ? { documentEvidenceIds: documents.files.map(file => file.id) } : {}),
                }); }} />}
              <View style={styles.secondary}>
                <View style={styles.secondaryItem}><Button label={state.frozen && !state.mutation.variables?.submission ? 'Thử lại lưu nháp' : correction ? 'Lưu phân loại đã sửa' : 'Lưu nháp'} variant="outline" loading={sending}
                  renderIcon={color => <Save size={18} color={color} />}
                  disabled={restoring || conflict || (state.frozen && !!state.mutation.variables?.submission)} onPress={() => { void state.save(); }} /></View>
                <View style={styles.secondaryItem}><Button label="Đóng" accessibilityLabel="Đóng nhập liệu" variant="ghost" disabled={sending} onPress={close} /></View>
              </View>
            </View>
          </View>} />
      </KeyboardAvoidingView>
      <ConfirmationModal visible={state.discard} title="Bỏ thay đổi chưa lưu?"
        description="Bạn có thay đổi chưa được lưu. Bạn có chắc chắn muốn rời khỏi trang không?" busy={busy}
        onConfirm={state.discardChanges} onCancel={() => state.setDiscard(false)} />
      <LocationPicker state={locations} title="Vị trí tại khu chờ cất hàng" />
    </SafeAreaView></SafeAreaProvider>
  </Modal>;
}
const styles = StyleSheet.create({ root: { flex: 1 }, content: { width: '100%', maxWidth: 640, alignSelf: 'center', padding: 20, gap: 16 },
  card: { gap: 8, padding: 14, borderWidth: 1, borderRadius: Radius.lg },
  actions: { gap: 8, marginTop: 8, paddingTop: 16, borderTopWidth: 1 },
  secondary: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, secondaryItem: { flexGrow: 1, flexBasis: 130 },
  group: { gap: 16 }, footer: { gap: 12 }, title: { fontFamily: FontFamily.bold, fontSize: 22, lineHeight: 30 },
  sectionTitle: { fontFamily: FontFamily.semibold, fontSize: 16, lineHeight: 24 } });
