import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import { useIsFocused } from 'expo-router/react-navigation';

import { useNotificationRealtime } from '@/features/notifications/hooks/use-notification-realtime';
import { notificationSchema } from '@/features/notifications/notifications.schema';

import { P, type PermissionCode } from '@/config/permission-codes';
import { useAuth } from '@/features/auth/auth.store';
import type { UserProfile } from '@/features/auth/auth.types';
import { taskScopeMatches, type TaskScope } from '@/features/my-tasks/my-tasks';
import { useWarehouseAccess } from '@/features/warehouse-access/hooks/use-warehouse-access';
import { profileQueryKey } from '@/features/warehouse-access/warehouse-access';
import { useWarehouseSelection } from '@/features/warehouse-access/warehouse-access.store';
import { nonEmptyDotNetGuidSchema } from '@/lib/dotnet-guid.schema';

import { assertReceivingContext } from '../receiving';
import { receivingApi } from '../receiving.api';

export function useReceiptContext(mode: 'receiving' | 'putaway', documentId: string, entryReceiptId?: string | string[]) {
  const access = useWarehouseAccess();
  const client = useQueryClient();
  const validId = nonEmptyDotNetGuidSchema('Mã công việc không hợp lệ.').safeParse(documentId).success;
  const validEntry = entryReceiptId === undefined || (typeof entryReceiptId === 'string' && nonEmptyDotNetGuidSchema('Mã phiếu nhận không hợp lệ.').safeParse(entryReceiptId).success);
  const loginSessionId = useAuth.getState().loginSessionId;
  const canView = validEntry && access.ready && validId && !!access.profile.data?.permissions.includes(P.GOODS_RECEIPTS_VIEW);
  const { identity, warehouseId, revision, signature } = access.selection;
  const scope: TaskScope | null = canView && identity && warehouseId && signature ? { identity, warehouseId, revision, signature } : null;
  const prefix = scope ? ['warehouse', scope.identity, scope.warehouseId, scope.revision, 'receiving'] : ['receiving', 'blocked'];
  const contextKey = JSON.stringify([...prefix, mode, documentId, ...(entryReceiptId === undefined ? [] : [entryReceiptId])]);
  const [saved, setSaved] = useState<{ key: string; id: string | null; evidenceKey: string } | null>(null);
  const evidenceSession = useRef(0);
  const userId = access.profile.data?.id ?? '';
  const task = useQuery({
    queryKey: [...prefix, 'task', documentId], enabled: !!scope && mode === 'receiving', retry: false,
    queryFn: ({ signal }) => receivingApi.task(scope!.warehouseId, userId, documentId, signal),
  });
  const receiptId = mode === 'putaway' ? documentId : typeof entryReceiptId === 'string' && validEntry ? entryReceiptId
    : saved?.key === contextKey ? saved.id : task.data?.activeGoodsReceiptId ?? null;
  const focused = useIsFocused();
  const refreshFromNotification = useCallback((event?: unknown) => {
    if (!canView || !identity || !warehouseId || !signature ||
      !taskScopeMatches({ identity, warehouseId, revision, signature }, useWarehouseSelection.getState())) return;
    if (event !== undefined) {
      const reference = notificationSchema.pick({ referenceType: true, referenceId: true }).safeParse(event);
      if (!reference.success || !(reference.data.referenceType === 'GoodsReceipt' && reference.data.referenceId === receiptId ||
        mode === 'receiving' && reference.data.referenceType === 'InboundRequest' && reference.data.referenceId === documentId)) return;
    }
    void client.invalidateQueries({ queryKey: ['warehouse', identity, warehouseId, revision, 'receiving'] });
  }, [canView, client, documentId, identity, warehouseId, revision, signature, mode, receiptId]);
  useNotificationRealtime(focused && canView && !!access.profile.data?.permissions.includes(P.NOTIFICATIONS_VIEW),
    identity, signature, refreshFromNotification);
  const evidenceKey = saved?.key === contextKey ? saved.evidenceKey : `${contextKey}:${receiptId ?? 'new'}`;
  const receipt = useQuery({
    queryKey: [...prefix, 'receipt', receiptId], enabled: !!scope && !!receiptId, retry: false,
    queryFn: async ({ signal }) => {
      const result = await receivingApi.receipt(receiptId!, scope!.warehouseId, userId, mode, mode === 'receiving' ? documentId : undefined, signal);
      if (result.id !== receiptId) throw new Error('Máy chủ trả về phiếu nhận không đúng yêu cầu.');
      return result;
    },
  });
  if (mode === 'receiving' && entryReceiptId === undefined && saved?.key !== contextKey && receiptId &&
    receipt.isSuccess && !receipt.isFetching && !receipt.isError && receipt.data?.id === receiptId &&
    receipt.data.warehouseId === scope?.warehouseId && receipt.data.inboundRequestId === documentId && receipt.data.receivingAssignedTo === userId)
    setSaved({ key: contextKey, id: receiptId, evidenceKey });
  const actions = useQuery({ queryKey: [...prefix, 'actions', receiptId], enabled: !!scope && !!receiptId && receipt.isSuccess,
    queryFn: ({ signal }) => receivingApi.actions(receiptId!, signal), retry: false });
  function assertCurrent(permission: PermissionCode) {
    if (useAuth.getState().loginSessionId !== loginSessionId || !scope || !taskScopeMatches(scope, useWarehouseSelection.getState()))
      throw new Error('Kho hoặc phiên làm việc đã thay đổi. Vui lòng mở lại công việc.');
    assertReceivingContext(scope, client.getQueryData<UserProfile>(profileQueryKey), useAuth.getState().signedIn, permission);
  }
  function assertAction(action: string, expectedVersion: string, permission: PermissionCode) {
    assertCurrent(permission);
    if (receipt.isError || receipt.isFetching || actions.isError || actions.isFetching || receipt.data?.version !== expectedVersion ||
      actions.data?.currentVersion !== expectedVersion || !actions.data.allowedActions.includes(action))
      throw new Error('Dữ liệu hoặc quyền thao tác đã thay đổi. Vui lòng tải lại trước khi tiếp tục.');
  }
  const permission = (value: PermissionCode) => canView && !!access.profile.data?.permissions.includes(value);
  const allowed = (value: string) => !!receipt.data && !receipt.isFetching && !receipt.isError &&
    !actions.isFetching && !actions.isError && actions.data?.currentVersion === receipt.data.version && actions.data.allowedActions.includes(value);
  async function refresh() {
    await client.invalidateQueries({ queryKey: prefix });
  }
  async function refreshWarehouse() {
    if (scope) await client.invalidateQueries({ queryKey: ['warehouse', scope.identity, scope.warehouseId, scope.revision] });
  }
  function rememberReceipt(id: string | null) {
    setSaved({ key: contextKey, id, evidenceKey: id === null ? `${contextKey}:new:${++evidenceSession.current}` : evidenceKey });
  }
  return { access, client, scope, prefix, contextKey, mode, documentId, canView, validId: validId && validEntry, userId,
    task, receiptId, receipt, actions, assertCurrent, assertAction, permission, allowed, refresh, refreshWarehouse, rememberReceipt, evidenceKey };
}
export type ReceiptContext = ReturnType<typeof useReceiptContext>;
