import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { useTransferPutawayAllocation } from './use-transfer-putaway-allocation';

type State = ReturnType<typeof useTransferPutawayAllocation>;
interface ScanTarget {
  fieldId: string; lineId: string; lotId: string | null; slotId: string;
  kind: 'slot' | 'product'; scope: string; sku: string; path: string;
}
const scope = (state: State) => JSON.stringify([state.execution.key, state.sheet?.receipt.version, state.sheet?.planVersion]);

function indexOf(value: ScanTarget, current: State) {
    if (!current.visible || current.locked || scope(current) !== value.scope) return -1;
    const index = current.fields.fields.findIndex(field => field.id === value.fieldId);
    const line = current.form.getValues(`lines.${index}`);
    return index >= 0 && line?.lineId === value.lineId && (line.lotId ?? null) === value.lotId &&
      line.destination?.id === value.slotId && (value.kind !== 'slot' || !line.slotCodeUnreadable) ? index : -1;
  }

/** The camera belongs to the workspace, never to a virtualized/collapsed row. */
export function useTransferPutawayScanner(state: State) {
  const latest = useRef(state);
  useLayoutEffect(() => { latest.current = state; });
  const [target, setTarget] = useState<ScanTarget | null>(null);
  const active = useRef<ScanTarget | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sequence = useRef(0);
  const [completed, setCompleted] = useState<{ fieldId: string; sequence: number } | null>(null);
  const close = useCallback((accepted = false) => {
    const previous = active.current;
    active.current = null; setTarget(null); setError(null);
    if (!accepted && previous) {
      const index = indexOf(previous, latest.current);
      if (index >= 0 && previous.kind === 'slot') latest.current.changeScan(index, '');
    }
    if (accepted && previous?.kind === 'slot')
      setCompleted({ fieldId: previous.fieldId, sequence: ++sequence.current });
  }, []);
  const valid = !!target && indexOf(target, state) >= 0;
  // Reset the remembered target as well, so restoring a row cannot reopen a dismissed camera.
  if (target && !valid) { setTarget(null); setError(null); }
  useLayoutEffect(() => { if (!target || !valid) active.current = null; }, [target, valid]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', next => { if (next !== 'active') close(); });
    return () => {
      subscription.remove();
      const previous = active.current;
      active.current = null;
      if (previous?.kind === 'slot') {
        const index = indexOf(previous, latest.current);
        if (index >= 0) latest.current.changeScan(index, '');
      }
    };
  }, [close]);
  function open(index: number, kind: ScanTarget['kind']) {
    if (active.current) return;
    const current = latest.current, line = current.form.getValues(`lines.${index}`);
    const fieldId = current.fields.fields[index]?.id;
    const row = current.sheet?.rows.find(row => row.lineId === line?.lineId && row.lotId === line?.lotId);
    if (!current.visible || current.locked || !line?.destination || !fieldId || !row || kind === 'slot' && line.slotCodeUnreadable) return;
    if (kind === 'slot') current.changeScan(index, '');
    const next: ScanTarget = { fieldId, lineId: line.lineId, lotId: line.lotId, slotId: line.destination.id,
      scope: scope(current), kind, sku: row.sku, path: line.destination.path };
    active.current = next; setTarget(next); setError(null);
  }
  async function scan(code: string) {
    const original = active.current;
    if (!original) return false;
    const index = indexOf(original, latest.current);
    if (index < 0) { close(); return false; }
    const current = latest.current;
    const accepted = original.kind === 'slot' ? await current.scanSlot(index, code) : current.productScan(index, code);
    if (active.current !== original || indexOf(original, latest.current) < 0) return false;
    if (accepted) close(true);
    else setError(original.kind === 'slot'
      ? 'Mã không khớp vị trí cất hoặc chưa xác minh được. Quét lại đúng nhãn kệ/ô đã chọn.'
      : 'Mã hàng không khớp. Quét lại đúng sản phẩm của dòng này.');
    return accepted;
  }
  const acknowledgeCompletion = useCallback((sequence: number) => {
    setCompleted(value => value?.sequence === sequence ? null : value);
  }, []);
  return { target: valid ? target : null, error, completed, acknowledgeCompletion, open, close: () => close(), scan };
}
