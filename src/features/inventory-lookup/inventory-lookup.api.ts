import { api, unwrap, type ApiResponse } from '@/lib/api';
import { nonEmptyDotNetGuidSchema } from '@/lib/dotnet-guid.schema';

import { assertBarcodeScope, assertInventoryScope, exactInventoryFilter } from './inventory-lookup';
import { barcodeMatchSchema, barcodeResultSchema, inventoryListSchema, lookupInputSchema,
  type BarcodeMatch, type LookupInput } from './inventory-lookup.schema';

export const inventoryLookupApi = {
  resolve: async (warehouseId: string, input: LookupInput, signal?: AbortSignal) => {
    nonEmptyDotNetGuidSchema('Vui lòng chọn kho.').parse(warehouseId);
    const parsed = lookupInputSchema.parse(input);
    const kinds: ('Product' | 'Location')[] = /^KOVIA:LOC:/i.test(parsed.code) ? ['Location']
      : parsed.kind === 'Auto' ? ['Product', 'Location'] : [parsed.kind];
    const matches: BarcodeMatch[] = [];
    let totalCount = 0;
    for (const kind of kinds) {
      if (signal?.aborted) throw new Error('Đã hủy tra cứu mã.');
      const response = await api.get<ApiResponse<unknown>>('/inventory/barcode-lookup', {
        params: { warehouseId, code: parsed.code, kind }, signal,
      });
      const result = assertBarcodeScope(barcodeResultSchema.parse(unwrap(response)), warehouseId, kind);
      matches.push(...result.matches);
      totalCount += result.totalCount;
    }
    return { matches: matches.slice(0, 50), totalCount };
  },
  list: async (warehouseId: string, match: BarcodeMatch | null, pageNumber: number, signal?: AbortSignal) => {
    nonEmptyDotNetGuidSchema('Vui lòng chọn kho.').parse(warehouseId);
    if (!Number.isInteger(pageNumber) || pageNumber < 1) throw new Error('Trang không hợp lệ.');
    if (match && barcodeMatchSchema.parse(match).warehouseId !== warehouseId)
      throw new Error('Kết quả tra mã không thuộc kho đang chọn.');
    const response = await api.get<ApiResponse<unknown>>('/inventory', {
      params: { warehouseId, pageNumber, pageSize: 20, ...(match ? exactInventoryFilter(match) : {}) }, signal,
    });
    return assertInventoryScope(inventoryListSchema.parse(unwrap(response)), warehouseId, match);
  },
};
