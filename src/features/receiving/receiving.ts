import { P, type PermissionCode } from '@/config/permission-codes';
import type { UserProfile } from '@/features/auth/auth.types';
import type { TaskScope } from '@/features/my-tasks/my-tasks';
import { warehouseSnapshot } from '@/features/warehouse-access/warehouse-access';

import type { PutAwayForm, Receipt, ReceiptForm, ReceivingTask } from './receiving.schema';

export { warehouseCommand as receiptCommand, type WarehouseCommandMemory as ReceiptCommandMemory } from '@/lib/warehouse-command';
export function receivingStagingLabel(displayPath: string) {
  return displayPath.split(' / ')[0].trim().replace(/\s*·\s*/, ' - ');
}
export function assertReceivingContext(scope: TaskScope, profile: UserProfile | undefined, signedIn: boolean, permission: PermissionCode) {
  const snapshot = profile ? warehouseSnapshot(profile) : null;
  if (!signedIn || !snapshot?.activeUser || !snapshot.compatible || snapshot.identity !== scope.identity ||
    snapshot.signature !== scope.signature || !snapshot.warehouses.some(warehouse => warehouse.id === scope.warehouseId) ||
    !profile?.permissions.includes(P.GOODS_RECEIPTS_VIEW) || !profile.permissions.includes(permission))
    throw new Error('Kho, tài khoản hoặc quyền đã thay đổi. Vui lòng tải lại.');
}
export function assertReceivingTask(task: ReceivingTask, warehouseId: string, userId: string, inboundId: string) {
  if (task.warehouseId !== warehouseId || task.inboundRequestId !== inboundId || task.assignedTo !== userId)
    throw new Error('Không tìm thấy công việc nhận hàng trong phạm vi được giao.');
  return task;
}
export function assertReceiptScope(receipt: Receipt, warehouseId: string, userId: string, mode: 'receiving' | 'putaway', inboundId?: string) {
  if (receipt.warehouseId !== warehouseId || (inboundId && receipt.inboundRequestId !== inboundId) ||
    (mode === 'putaway' ? receipt.putAwayAssignedTo : receipt.receivingAssignedTo) !== userId)
    throw new Error('Phiếu nhận không thuộc kho hoặc công việc được giao cho bạn.');
  return receipt;
}
function precisionMatches(value: number, precision: number) {
  const scaled = value * 10 ** precision;
  return Number.isSafeInteger(Math.round(scaled)) && Math.abs(scaled - Math.round(scaled)) < 1e-7;
}
// Convert only exactly representable entered quantities to the database's two-decimal base scale.
function receiptBaseCents(quantity: number, factor: number, precision: number, basePrecision: number): bigint | null {
  function scaled(value: number, digits: number) {
    if (!Number.isFinite(value) || value < 0 || value >= 1e16 || !Number.isInteger(digits) || digits < 0 || digits > 6) return null;
    const fixed = value.toFixed(digits);
    return Number(fixed) === value ? BigInt(fixed.replace('.', '')) : null;
  }
  const entered = scaled(quantity, precision);
  const conversion = scaled(factor, 6);
  if (entered === null || conversion === null || conversion <= 0n || !Number.isInteger(basePrecision) || basePrecision < 0 || basePrecision > 6) return null;
  const denominator = 10n ** BigInt(precision + 4);
  if (entered * conversion % denominator !== 0n) return null;
  const cents = entered * conversion / denominator;
  return cents <= BigInt(Number.MAX_SAFE_INTEGER) && cents % (10n ** BigInt(2 - Math.min(2, basePrecision))) === 0n ? cents : null;
}

export function getFullReceiptQuantity(line: ReceivingTask['lines'][number], unitId: string) {
  const isBaseUnit = unitId === line.baseUnitId;
  if (!isBaseUnit && unitId !== line.enteredUnitId) return null;
  const factor = isBaseUnit ? 1 : line.conversionFactorSnapshot;
  const precision = isBaseUnit ? line.baseUnitQuantityPrecision : line.enteredUnitQuantityPrecision;
  if (!Number.isFinite(factor) || factor <= 0 || !Number.isInteger(precision) || precision < 0 || precision > 6) return null;
  const quantity = Number((line.remainingQuantity / factor).toFixed(precision));
  const cents = receiptBaseCents(quantity, factor, precision, line.baseUnitQuantityPrecision);
  const remaining = receiptBaseCents(line.remainingQuantity, 1, 2, line.baseUnitQuantityPrecision);
  return quantity > 0 && cents !== null && cents === remaining ? quantity : null;
}
/** Whole scan units still available after quantities already entered, using the six-decimal conversion contract. */
export function getReceiptScanAllowance(remainingQuantity: number, factor: number | undefined, enteredQuantity: number) {
  function scaled(value: number | undefined) {
    if (value === undefined || !Number.isFinite(value) || value < 0 || value >= 1e16) return null;
    const fixed = value.toFixed(6);
    return Number(fixed) === value ? BigInt(fixed.replace('.', '')) : null;
  }
  const remaining = scaled(remainingQuantity);
  const conversion = scaled(factor);
  const entered = scaled(enteredQuantity);
  if (remaining === null || conversion === null || conversion <= 0n || entered === null) return null;
  const scale = 1_000_000n;
  const available = remaining * scale - entered * conversion;
  if (available <= 0n) return 0;
  const count = available / (conversion * scale);
  return count <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(count) : null;
}

export function assertReceiptQuantities(values: ReceiptForm, task: ReceivingTask) {
  for (const line of values.lines) {
    const original = task.lines.find(candidate => candidate.inboundRequestItemId === line.inboundRequestItemId);
    if (!original) throw new Error('Dòng hàng không thuộc yêu cầu nhận.');
    const base = line.enteredUnitId === original.baseUnitId;
    if (!base && line.enteredUnitId !== original.enteredUnitId) throw new Error('Đơn vị nhận không hợp lệ.');
    const factor = base ? 1 : original.conversionFactorSnapshot;
    const precision = base ? original.baseUnitQuantityPrecision : original.enteredUnitQuantityPrecision;
    const received = receiptBaseCents(line.receivedQty, factor, precision, original.baseUnitQuantityPrecision);
    const damaged = receiptBaseCents(line.damagedQty, factor, precision, original.baseUnitQuantityPrecision);
    const rejected = receiptBaseCents(line.rejectedQty, factor, precision, original.baseUnitQuantityPrecision);
    const remaining = receiptBaseCents(original.remainingQuantity, 1, 2, original.baseUnitQuantityPrecision);
    if (received === null || damaged === null || rejected === null || remaining === null)
      throw new Error('Đơn vị hoặc quy đổi đóng gói chưa hợp lệ. Vui lòng kiểm tra số lượng theo đơn vị cơ sở.');
    if (received > remaining) throw new Error('Số lượng nhận vượt phần còn được nhận. Vui lòng tải lại yêu cầu.');
    if (original.isLotTracked && !line.lotNumber) throw new Error('Vui lòng nhập số lô cho sản phẩm quản lý theo lô.');
    if (!original.isLotTracked && (line.lotNumber || line.manufacturedDate || line.expiryDate))
      throw new Error('Sản phẩm quản lý theo số lượng không nhận thông tin lô.');
  }
}
export function assertReceiptCorrection(values: ReceiptForm, receipt: Receipt) {
  if (values.receiptCode !== receipt.receiptCode || values.lines.length !== receipt.items.length)
    throw new Error('Không được đổi chứng từ hoặc dòng hàng đã thực nhận.');
  for (const line of values.lines) {
    const original = receipt.items.find(item => item.inboundRequestItemId === line.inboundRequestItemId);
    const precision = original?.allowedUnits.find(unit => unit.unitId === original.baseUnitId)?.quantityPrecision;
    if (!original || precision === undefined || line.enteredUnitId !== original.baseUnitId || line.receivedQty !== original.receivedQuantity || line.rejectedQty !== original.rejectedQuantity ||
      line.lotNumber !== (original.lotNumber ?? '') || line.manufacturedDate !== (original.manufacturedDate ?? '') || line.expiryDate !== (original.expiryDate ?? ''))
      throw new Error('Không được thay số hàng, đơn vị hoặc lô đã thực nhận bằng thao tác sửa phân loại.');
    if (!precisionMatches(line.damagedQty, precision) || !precisionMatches(line.damagedQty, 2))
      throw new Error('Số lượng phân loại chưa hợp lệ theo đơn vị cơ sở.');
  }
}
export function assertPlacement(values: PutAwayForm, receipt: Receipt) {
  const item = receipt.items.find(value => value.id === values.goodsReceiptItemId);
  const precision = item?.allowedUnits.find(value => value.unitId === item.baseUnitId)?.quantityPrecision;
  if (!item || precision === undefined || values.quantity > item.remainingPutAwayQuantity || !precisionMatches(values.quantity, precision) || !precisionMatches(values.quantity, 2))
    throw new Error('Số lượng cất vượt phần còn lại hoặc chưa hợp lệ theo đơn vị cơ sở.');
  if (!receipt.receivingSlotId || !receipt.arrivalStockPostedAt || receipt.status !== 'Approved' ||
    receipt.putAwayTaskExecutionStatus === 'Cancelled' || receipt.putAwayTaskRequiresReconciliation)
    throw new Error('Phiếu chưa đủ điều kiện cất hàng hoặc cần quản lý đối soát tồn thực nhận.');
  if (values.slotId === receipt.receivingSlotId) throw new Error('Vị trí cất phải khác vị trí nhận hàng.');
}
const RECEIPT_STATES: Readonly<Record<string, string>> = {
  Draft: 'Nháp', PendingApproval: 'Chờ duyệt', InspectionCorrectionRequired: 'Cần sửa kiểm hàng', Approved: 'Đã duyệt',
  Completed: 'Hoàn tất', Queued: 'Chờ bắt đầu', InProgress: 'Đang làm', Paused: 'Tạm dừng', Cancelled: 'Đã hủy',
};
export function receiptHistoryTransition(from: string | null, to: string | null) {
  const before = from ? RECEIPT_STATES[from] : undefined;
  const after = to ? RECEIPT_STATES[to] : undefined;
  return before && after ? `${before} → ${after}` : after ?? before ?? '';
}
export function receiptToForm(receipt: Receipt): ReceiptForm {
  return { receiptCode: receipt.receiptCode, lines: receipt.items.flatMap(item => item.inboundRequestItemId ? [{
    inboundRequestItemId: item.inboundRequestItemId, enteredUnitId: item.baseUnitId, receivedQty: item.receivedQuantity,
    damagedQty: item.damagedQuantity, exceptionReason: item.exceptionReason ?? '', lotNumber: item.lotNumber ?? '',
    rejectedQty: item.rejectedQuantity,
    manufacturedDate: item.manufacturedDate ?? '', expiryDate: item.expiryDate ?? '',
  }] : []) };
}
