import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { P } from '@/config/permission-codes';
import { useWarehouseAccess } from '@/features/warehouse-access/hooks/use-warehouse-access';
import { useWarehouseSelection } from '@/features/warehouse-access/warehouse-access.store';

import { useNotificationRealtime } from './use-notification-realtime';

export function useWorkspaceNotificationRealtime() {
  const access = useWarehouseAccess();
  const client = useQueryClient();
  const { identity, signature, warehouseId, revision } = access.selection;
  const permissions = access.profile.data?.permissions;
  const enabled = access.validated && !!access.profile.data?.tenantId && !!permissions?.includes(P.NOTIFICATIONS_VIEW);
  const canViewTasks = access.ready && !!permissions?.includes(P.WAREHOUSE_TASKS_VIEW_OWN);
  const refreshTasks = useCallback(() => {
    const current = useWarehouseSelection.getState();
    if (!canViewTasks || !identity || !warehouseId || current.transitioning || current.identity !== identity ||
      current.signature !== signature || current.warehouseId !== warehouseId || current.revision !== revision) return;
    // Home and the task tab use different feeds; keep both fresh without touching open document forms.
    void client.invalidateQueries({
      queryKey: ['warehouse', identity, warehouseId, revision],
      predicate: ({ queryKey }) => queryKey[4] === 'my-tasks' || queryKey[4] === 'warehouse-task-feed',
    });
  }, [client, canViewTasks, identity, signature, warehouseId, revision]);

  return useNotificationRealtime(enabled, identity, signature, refreshTasks);
}
