import type { AxiosRequestConfig } from 'axios';
import type { z } from 'zod';

import { api, unwrap, type ApiResponse } from '@/lib/api';
import { nonEmptyDotNetGuidSchema } from '@/lib/dotnet-guid.schema';

import { assertStockIssueScope } from './stock-issue';
import { dispatchCommandSchema, executionActionsSchema, pickingCommandSchema, stockIssueSchema, pickingDestinationSchema, reportPickIssueSchema } from './stock-issue.schema';

const id = nonEmptyDotNetGuidSchema('Mã phiếu xuất không hợp lệ.');
function guarded(assertCurrentContext: () => void): AxiosRequestConfig & { assertCurrentContext: () => void } { return { assertCurrentContext }; }
export const stockIssueApi = {
  reportIssue: (documentId: string, body: z.infer<typeof reportPickIssueSchema>, assertCurrentContext: () => void) => {
    id.parse(documentId); assertCurrentContext();
    return api.post<ApiResponse<unknown>>(`/stock-issue-requests/${documentId}/report-pick-issue`,
      reportPickIssueSchema.parse(body), guarded(assertCurrentContext)).then(unwrap);
  },
  destination: async (documentId: string, inventoryStockId: string, warehouseId: string) => {
    id.parse(documentId); id.parse(inventoryStockId); id.parse(warehouseId);
    const destination = pickingDestinationSchema.parse(unwrap(await api.get<ApiResponse<unknown>>(`/stock-issue-requests/${documentId}/picking-destination`, {
      params: { inventoryStockId },
    })));
    if (destination.stockIssueRequestId !== documentId || destination.inventoryStockId !== inventoryStockId || destination.warehouseId !== warehouseId)
      throw new Error('Vị trí chờ xuất không khớp công việc trong kho đang chọn.');
    return destination;
  },
  detail: async (documentId: string, warehouseId: string, userId: string, signal?: AbortSignal) => {
    id.parse(documentId);
    return assertStockIssueScope(stockIssueSchema.parse(unwrap(await api.get<ApiResponse<unknown>>(`/stock-issue-requests/${documentId}`, { signal }))), warehouseId, userId);
  },
  actions: async (documentId: string, signal?: AbortSignal) => {
    id.parse(documentId);
    return executionActionsSchema.parse(unwrap(await api.get<ApiResponse<unknown>>(`/stock-issue-requests/${documentId}/allowed-actions`, { signal })));
  },
  pick: async (documentId: string, body: z.infer<typeof pickingCommandSchema>, assertCurrentContext: () => void) => {
    id.parse(documentId); assertCurrentContext();
    const result = unwrap(await api.post<ApiResponse<unknown>>(`/stock-issue-requests/${documentId}/picks`, pickingCommandSchema.parse(body), guarded(assertCurrentContext)));
    // A successful commit must not become a failed command after a screen/scope transition.
    return result;
  },
  dispatch: async (documentId: string, body: z.infer<typeof dispatchCommandSchema>, assertCurrentContext: () => void) => {
    id.parse(documentId); assertCurrentContext();
    const result = unwrap(await api.post<ApiResponse<unknown>>(`/stock-issue-requests/${documentId}/dispatch`, dispatchCommandSchema.parse(body), guarded(assertCurrentContext)));
    assertCurrentContext(); return result;
  },
};
