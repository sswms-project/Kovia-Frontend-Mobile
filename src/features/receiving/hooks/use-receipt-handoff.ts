import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { API_BASE_URL } from '@/lib/api';
import { formDraftStorage } from '@/lib/form-draft-storage';
import { useAuth } from '@/features/auth/auth.store';
import { P } from '@/config/permission-codes';
import { useScreenExit } from '@/hooks/use-screen-exit';
import type { Receipt } from '../receiving.schema';
import type { ReceiptContext } from './use-receipt-context';

export function canContinueToPutaway(receipt: Receipt, userId: string, actions: { currentVersion: string | null; allowedActions: readonly string[] }) {
  return receipt.status === 'Approved' && receipt.putAwayAssignedTo === userId && !!userId &&
    !receipt.keptAtReceiving && !!receipt.receivingSlotId && !!receipt.arrivalStockPostedAt &&
    !receipt.putAwayTaskRequiresReconciliation && !receipt.putAwayTaskCancelledAt &&
    receipt.putAwayTaskExecutionStatus !== 'Cancelled' && receipt.putAwayTaskExecutionStatus !== 'Completed' &&
    receipt.items.some(item => item.remainingPutAwayQuantity > 0) &&
    actions.currentVersion === receipt.version && actions.allowedActions.includes('PutAway');
}

/** Follow an approval only while the employee stays on this receiving screen. */
export function useReceiptHandoff(context: ReceiptContext, paused: boolean) {
  const exit = useScreenExit();
  const loginSessionId = useAuth.getState().loginSessionId;
  const exitRef = useRef(exit);
  useEffect(() => { exitRef.current = exit; }, [exit]);
  const latest = useRef(context);
  useEffect(() => { latest.current = context; }, [context]);
  const followed = useRef<string | null>(null);
  const [transitioning, setTransitioning] = useState(false);
  const receipt = context.receipt.data;
  const watching = context.mode === 'receiving' && context.canView && !!exit && !!context.receiptId && !paused &&
    (!exit?.leaving || transitioning) && (receipt?.status === 'PendingApproval' || receipt?.status === 'Approved') &&
    !receipt.keptAtReceiving && !receipt.putAwayTaskCancelledAt && !receipt.putAwayTaskRequiresReconciliation &&
    receipt.putAwayTaskExecutionStatus !== 'Cancelled' && receipt.putAwayTaskExecutionStatus !== 'Completed' &&
    receipt.items.some(item => item.remainingPutAwayQuantity > 0);
  const key = `${context.contextKey}:${context.receiptId}`;
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  useFocusEffect(useCallback(() => {
    if (!watching || !receipt?.version) return;
    followed.current = null;
    let active = true;
    let foreground = AppState.currentState === 'active';
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function cancelTimer() { if (timer) clearTimeout(timer); timer = undefined; }
    async function check() {
      if (!active || !foreground || running || followed.current === key) return;
      running = true;
      const canNavigate = exitRef.current?.capture() ?? (() => true);
      try {
        latest.current.assertCurrent(P.GOODS_RECEIPTS_VIEW);
        const detail = await latest.current.receipt.refetch();
        if (!active || !foreground || detail.isError || !detail.data) return;
        const actions = await latest.current.actions.refetch();
        if (!active || !foreground || !canNavigate() || actions.isError || !actions.data) return;
        const current = latest.current;
        current.assertCurrent(P.GOODS_RECEIPTS_PUTAWAY);
        if (`${current.contextKey}:${current.receiptId}` !== key || detail.data.id !== current.receiptId ||
          detail.data.warehouseId !== current.scope?.warehouseId || detail.data.inboundRequestId !== current.documentId ||
          detail.data.receivingAssignedTo !== current.userId || !canContinueToPutaway(detail.data, current.userId, actions.data)) return;
        if (!canNavigate()) return;
        const pending = await formDraftStorage.pending(JSON.stringify([API_BASE_URL, current.scope?.identity,
          current.scope?.warehouseId, 'receipt-handoff', current.documentId]));
        if (!active || !foreground || !canNavigate()) return;
        if (pending.length) { setFailure({ key, message: 'Còn thao tác chưa được đối soát trên thiết bị. Kiểm tra lại phiếu trước khi tiếp tục cất hàng.' }); return; }
        setFailure(previous => previous?.key === key ? null : previous);
        const boundary = exitRef.current;
        if (!boundary) return;
        setTransitioning(true);
        await boundary.request(() => {
          const current = latest.current;
          current.assertCurrent(P.GOODS_RECEIPTS_PUTAWAY);
          if (!active || !foreground || useAuth.getState().loginSessionId !== loginSessionId ||
            `${current.contextKey}:${current.receiptId}` !== key ||
            current.receipt.data?.id !== current.receiptId || current.receipt.data.warehouseId !== current.scope?.warehouseId ||
            current.receipt.data.inboundRequestId !== current.documentId || current.receipt.data.receivingAssignedTo !== current.userId ||
            current.receipt.data.version !== detail.data.version || current.receipt.isFetching || current.receipt.isError ||
            current.actions.isFetching || current.actions.isError || !current.actions.data ||
            !canContinueToPutaway(current.receipt.data, current.userId, current.actions.data)) return;
          router.replace({ pathname: '/(account)/putaway/[id]', params: { id: detail.data.id } });
          followed.current = key;
        }, 'tiếp tục cất hàng', false, true);
      } catch (error) {
        if (active && foreground && useAuth.getState().loginSessionId === loginSessionId)
          setFailure({ key, message: error instanceof Error ? error.message : 'Chưa kiểm tra được bước cất hàng. Vui lòng tải lại.' });
      } finally {
        setTransitioning(false);
        running = false;
        if (active && foreground) timer = setTimeout(() => {
          // A native no-op must not suppress future checks while this screen remains focused.
          followed.current = null;
          void check();
        }, 5000);
      }
    }
    const subscription = AppState.addEventListener('change', state => {
      foreground = state === 'active'; cancelTimer();
      if (foreground) void check();
    });
    void check();
    return () => { active = false; cancelTimer(); subscription.remove(); };
  }, [watching, key, receipt?.version, loginSessionId]));
  return { watching, error: failure?.key === key ? failure.message : null };
}
