import { Camera, CheckCheck } from 'lucide-react-native';
import { useState } from 'react';
import type { UseFormReturn } from 'react-hook-form';
import { StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/text-field';
import { FontFamily, Radius } from '@/constants/theme';
import { ScanCodeButton } from '@/features/scanner/components/scan-code-button';
import { codesMatch } from '@/features/scanner/warehouse-scan';
import { useTheme } from '@/hooks/use-theme';
import { formatQuantity } from '@/lib/number-format';

import { getFullReceiptQuantity, getReceiptScanAllowance } from '../../receiving';
import type { ReceiptForm, ReceivingTask } from '../../receiving.schema';

interface ReceiveQuickActionsProps {
  readonly task: ReceivingTask;
  readonly form: UseFormReturn<ReceiptForm>;
  readonly disabled: boolean;
}

/** Same two shortcuts as the web: scan to add one at a time, or fill every line when the delivery is complete. */
export function ReceiveQuickActions({ task, form, disabled }: ReceiveQuickActionsProps) {
  const theme = useTheme();
  const [code, setCode] = useState('');
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const options = { shouldDirty: true, shouldValidate: true } as const;
  const indexOf = (itemId: string) => form.getValues('lines').findIndex(line => line.inboundRequestItemId === itemId);

  function receiveAll() {
    let skipped = 0;
    for (const taskLine of task.lines) {
      const index = indexOf(taskLine.inboundRequestItemId);
      if (index < 0) continue;
      const value = form.getValues(`lines.${index}`);
      if (value.rejectedQty > 0) { skipped += 1; continue; }
      let quantity = getFullReceiptQuantity(taskLine, value.enteredUnitId);
      if (quantity === null) {
        // The remainder is not a whole number of the chosen unit, so switch to the base unit.
        quantity = getFullReceiptQuantity(taskLine, taskLine.baseUnitId);
        if (quantity === null) { skipped += 1; continue; }
        form.setValue(`lines.${index}.enteredUnitId`, taskLine.baseUnitId, options);
        form.setValue(`lines.${index}.damagedQty`, 0, options);
      }
      form.setValue(`lines.${index}.receivedQty`, quantity, options);
    }
    setFeedback(skipped ? { ok: false, message: `Còn ${skipped} dòng chưa điền được. Kiểm tra số từ chối của các dòng đó.` }
      : { ok: true, message: 'Đã điền đủ số lượng còn lại cho mọi dòng. Sửa dòng nào thiếu hoặc hỏng nếu có.' });
  }

  function fail(message: string) { setFeedback({ ok: false, message }); return false; }

  function scan(raw: string) {
    if (disabled) return false;
    setCode('');
    if (!raw.trim()) return fail('Vui lòng quét hoặc nhập mã hàng.');
    const taskLine = task.lines.find(line => codesMatch(raw, line.productSKU, line.barcodeValue,
      `${line.productSKU}-${line.productId.replace(/-/g, '')}`));
    if (!taskLine) return fail(`Mã ${raw.trim()} không thuộc yêu cầu nhập này. Kiểm tra lại hàng vừa giao.`);
    const index = indexOf(taskLine.inboundRequestItemId);
    if (index < 0) return fail(`${taskLine.productName} không nằm trong phiếu này.`);
    const value = form.getValues(`lines.${index}`);
    const base = value.enteredUnitId === taskLine.baseUnitId;
    const factor = base ? 1 : taskLine.conversionFactorSnapshot;
    const current = Number.isFinite(value.receivedQty) ? value.receivedQty : 0;
    if (!getReceiptScanAllowance(taskLine.remainingQuantity, factor, current))
      return fail(`${taskLine.productName} đã đủ số lượng còn lại của yêu cầu. Hàng dư cần báo quản lý.`);
    const next = current + 1;
    form.setValue(`lines.${index}.receivedQty`, next, options);
    setFeedback({ ok: true, message: `${taskLine.productName}: ${next}/${formatQuantity(taskLine.remainingQuantity / factor, 6)} ${base ? taskLine.baseUnitName : taskLine.enteredUnitName}.` });
    return true;
  }

  const hint = [styles.hint, { color: theme.textSecondary }];
  const message = feedback && <Text accessibilityLiveRegion="polite" style={[styles.feedback, { color: feedback.ok ? theme.primary : theme.error }]}>{feedback.message}</Text>;
  return <View style={[styles.block, { backgroundColor: theme.card, borderColor: theme.border }]}>
    <ScanCodeButton continuous label="Quét bằng camera" title="Quét mã hàng nhận" status={feedback?.message} disabled={disabled}
      renderIcon={color => <Camera size={18} color={color} />} onScan={scan} />
    {message}
    <Text style={hint}>Mỗi lần quét hợp lệ cộng 1 theo đơn vị nhận đang chọn ở dòng hàng. Kiểm tra đơn vị trước khi quét; quét mã không tự gửi phiếu.</Text>
    <TextField hideLabel label="Quét mã hàng vừa nhận" value={code} editable={!disabled} onChangeText={setCode}
      placeholder="Quét mã vạch hoặc SKU, mỗi lần quét cộng 1" autoCapitalize="none" autoCorrect={false}
      submitBehavior="submit" onSubmitEditing={() => { scan(code); }} />
    <Button label="Cộng 1" variant="outline" disabled={disabled || !code.trim()} onPress={() => { scan(code); }} />
    <Button label="Nhận đủ tất cả" variant="outline" disabled={disabled} renderIcon={color => <CheckCheck size={18} color={color} />} onPress={receiveAll} />
    {!feedback && <Text style={hint}>Chỉ bấm “Nhận đủ tất cả” sau khi đã kiểm đếm thực tế. Xác nhận nhận hàng ghi tồn chờ kiểm; kết quả kiểm hàng vẫn cần được người có quyền phê duyệt trước khi cất.</Text>}
  </View>;
}

const styles = StyleSheet.create({
  block: { gap: 10, padding: 14, borderWidth: 1, borderRadius: Radius.lg },
  hint: { fontFamily: FontFamily.regular, fontSize: 12, lineHeight: 18 },
  feedback: { fontFamily: FontFamily.medium, fontSize: 14, lineHeight: 20 },
});
