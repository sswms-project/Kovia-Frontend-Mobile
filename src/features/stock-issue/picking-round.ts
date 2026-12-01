import { assertPick, stockIssuePickQueue } from './stock-issue';
import { pickingRoundDraftSchema, pickingRoundRowsSchema, type PickingRoundRow, type PickForm, type StockIssue } from './stock-issue.schema';

export function pickingRowKey(row: Pick<PickForm, 'stockIssueRequestItemId' | 'inventoryStockId'>) {
  return `${row.stockIssueRequestItemId}:${row.inventoryStockId}`;
}

export function readPickingRound(rowsJson: string): PickingRoundRow[] {
  return pickingRoundRowsSchema.parse(JSON.parse(rowsJson));
}

export function writePickingRound(rows: readonly PickingRoundRow[]) {
  const parsed = pickingRoundRowsSchema.parse(rows);
  if (new Set(parsed.map(pickingRowKey)).size !== parsed.length) throw new Error('Nguồn hàng bị lặp trong lượt.');
  return pickingRoundDraftSchema.parse({ rowsJson: JSON.stringify(parsed) }).rowsJson;
}

export function assertPickingRound(rows: readonly PickForm[], document: StockIssue) {
  if (!rows.length) throw new Error('Chưa có dòng hàng trong lượt.');
  const seen = new Set<string>();
  const totals = new Map<string, number>();
  for (const row of rows) {
    const key = pickingRowKey(row);
    if (seen.has(key)) throw new Error('Nguồn hàng bị lặp trong lượt.');
    seen.add(key);
    assertPick(row, document);
    const item = document.items.find(candidate => candidate.id === row.stockIssueRequestItemId)!;
    const total = (totals.get(item.id) ?? 0) + Math.round(row.pickedQuantity * 100);
    totals.set(item.id, total);
    if (total > Math.round((item.quantity - item.pickedQuantity) * 100))
      throw new Error('Tổng lượng gom qua các nguồn vượt số lượng còn phải lấy.');
  }
}

export function remainingPickingQueue(document: StockIssue, rows: readonly PickingRoundRow[]) {
  return stockIssuePickQueue(document.items).filter(({ item, location }) => {
    const total = rows.filter(row => row.stockIssueRequestItemId === item.id).reduce((sum, row) => sum + Math.round(row.pickedQuantity * 100), 0);
    return total < Math.round((item.quantity - item.pickedQuantity) * 100) &&
      !rows.some(row => row.stockIssueRequestItemId === item.id && row.inventoryStockId === location.inventoryStockId);
  });
}
