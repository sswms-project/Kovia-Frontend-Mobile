# Mobile — lưu và khôi phục nội dung nhập dở

Ngày: 07/12/2026. Nhánh: `feat/huytv`; baseline `97c899b`.
Triển khai phần Mobile của `outputs/ke-hoach-luu-khoi-phuc-form-mobile-web-20261207.md`.
Trạng thái: đã triển khai và kiểm thử tự động; **chưa nghiệm thu trên thiết bị thật**. Web là giai đoạn riêng.

## Phạm vi màn và trường

| Màn | Nội dung lưu/khôi phục | Kiểm tra khi khôi phục |
|---|---|---|
| Rà soát OCR | 7 trường header, xác nhận kho, ghép từng dòng OCR, lượng đạt/hỏng, lý do, lô/ngày; mã phiếu nhận và ID điểm chờ cất | Đúng import, yêu cầu nhập, kho, phiên bản task/review và danh sách số dòng OCR; vị trí phải có trong metadata hiện hành hoặc chọn lại |
| Khách trả hàng | ID dòng trả, tình trạng và ID vị trí cất | Đúng task, phiếu, nhân viên được phân công, trạng thái InProgress và cả phiên bản task/phiếu; kiểm tra lại vị trí phù hợp và quét lại |
| Trả nhà cung cấp | ID dòng và số lượng thực giao, kể cả ô chưa nhập | Cùng phạm vi/phiên bản như khách trả; bắt buộc quét lại vị trí và sản phẩm trước khi giao |
| Xuất theo lượt gom | Các dòng đã ghi nhận tạm trong lượt; thêm ID dòng/nguồn và số lượng của dòng chưa gom | Không tính dòng đang sửa vào tổng hai lần; phải ghi nhận tạm hoặc bỏ thay đổi trước khi gửi lượt; không chuyển sang nguồn khác khi còn dòng nhập dở |
| Điều chuyển nhận/cất | Số tốt/hỏng/thiếu, lý do, cách xử lý hàng đạt, số thực cất/ghi chú; thêm ID/mã vị trí nhận, cách ly và thực cất; điểm chờ nhận trước Start | Nạp lại vị trí từ API theo đúng kho và ID. Không dùng metadata cũ làm bằng chứng; quét lại. Không tự đổi vị trí bị mất sang một vị trí khác |
| Nhập thủ công, cất nhập, kiểm kê, xuất từng dòng, điều chuyển lấy/phân bổ, di chuyển, báo ngoại lệ | Giữ hook lưu hiện có; sửa cơ chế dùng chung để không lưu hydration/reset, không hồi sinh nháp đã bỏ | Chạy lại toàn bộ regression. Riêng chủ động dùng kế hoạch cất nhập vẫn là thay đổi cần lưu, không coi như nạp mặc định |

Không lưu ảnh, token hay bằng chứng quét vào nội dung mới. Khi khôi phục có nhắc kiểm tra, bổ sung ảnh và quét lại. Các trường local bổ sung không được gửi như field mới trong DTO nghiệp vụ.
Các lựa chọn mở camera, kết quả quét đang đếm chưa bấm xác nhận, ô tìm kiếm danh mục, modal xác nhận và lý do tạm dừng/chuyển trả công việc vẫn là UI tạm; không phục hồi như thao tác đã thực hiện.

## Vòng đời và dung lượng

- Dùng SecureStore và hook hiện có, không thêm dependency. Debounce 500 ms sau thay đổi cuối; thử flush khi xuống nền/rời form. Không phải ghi mỗi 500 ms và không bảo đảm thao tác cuối còn nếu app bị kill trước khi ghi xong.
- Chỉ field edit lên lịch lưu. `reset`/hydration hủy timer cũ và không ghi default đè bản trước. Khôi phục/bỏ, đổi scope hoặc phiên đăng nhập vô hiệu hóa callback cũ.
- Phiên bản nội dung được ghim theo lượt nhập; background refetch không gắn nội dung cũ với version mới. Bản lệch version không được tự dùng để gửi.
- Có schemaVersion 1; đọc được bản v1 cũ chưa có trường schemaVersion. Mapper riêng của OCR/trả hàng/điều chuyển nhận cho phép nội dung còn thiếu. Giá trị số trống serialize thành null được chuyển lại NaN trong form số, không thành số 0 hợp lệ. API gửi vẫn chạy schema và validation nghiệp vụ.
- Tối đa 12 bản, mỗi bản tối đa 50 chunk x 400 ký tự JSON. Không âm thầm loại bản còn hạn; khi đủ 12 mới tìm bản thường hết hạn để dọn. Nếu vẫn đầy, người dùng chọn đúng bản thường để bỏ; pending không được bỏ lấy chỗ. Có thể xem các bản của chính tài khoản/API qua nhiều kho.
- Khi vượt dung lượng, hiện lỗi riêng; không cắt bớt dòng. Giữ màn mở để hoàn tất online hoặc dùng lưu nháp server nếu màn hỗ trợ. Không hiển thị “đã lưu” khi ghi thất bại.
- Nội dung thường hết hạn sau 24 giờ; pending không hết hạn theo TTL. Đăng xuất và đăng nhập thành công vẫn xóa storage theo auth hiện hành; không hứa giữ bản lưu/pending qua đăng xuất. Nếu đã mất marker sau một lần gửi không rõ kết quả, phải kiểm tra chứng từ/lịch sử server trước khi thao tác lại.

## Contract lệnh chưa xác định kết quả

Không dùng bản nhập dở để dựng lại lệnh pending. Chỉ GET không thấy kết quả chưa chứng minh request trước đã thất bại.

| Thao tác | Contract hiện có và dữ liệu giữ | Hành vi sau gián đoạn / giới hạn |
|---|---|---|
| OCR lưu review | PUT `/inbound-document-imports/{id}/review`; GET cùng import kiểm tra review | Giữ nội dung, không gọi lại OCR chỉ để phục hồi. Chuỗi tạo nháp kiểm tra lại kết quả server trước bước tiếp |
| OCR tạo nháp | POST `.../{id}/draft-receipt`; GET import lấy GoodsReceiptId; BE trả phiếu đã tạo cho cùng import | Kiểm tra import trước tạo, tiếp tục trên phiếu đã có. Không upload import thay thế để né timeout |
| OCR gửi duyệt | POST receipt submit; marker gốc có commandId, fingerprint, version, import/receipt identity | Dùng POST `/goods-receipts/pending-commands/{commandId}/resolve`, sau đó GET receipt để xác minh trạng thái. Resolver trả ID không đồng nghĩa đã gửi duyệt. Không hỗ trợ/không truy cập được thì giữ marker |
| Nhận thủ công create/update/submit | Hook hiện có giữ command metadata và dùng resolver receipt | Giữ cơ chế đối soát hiện có, không khôi phục scan/ảnh để tự replay |
| Khách trả/NCC và Start/Pause/Return | `use-return-command` giữ nguyên command đã normalize, commandId, body và cả task/document version; API `/return-work/{supplier}/documents/{id}/actions`, `/goods-return-requests/{id}/restock`, `/supplier-returns/{id}/deliver` | BE có journal/replay. Mở lại đọc đúng command và chỉ retry nguyên lệnh đó. Nháp nội dung tách scope, không thay payload đang pending |
| Xuất theo lượt / từng dòng / dispatch | API stock-issue picks/dispatch, commandId và body bất biến còn trong hook khi phiên làm việc còn sống; marker bền có metadata/fingerprint | Retry trong phiên dùng đúng lệnh gốc. Sau app kill, generic marker không chứa toàn body và không có resolver receipt phù hợp cho picks: chặn lệnh thay thế, kiểm tra phiếu/lịch sử với quản lý. Không tuyên bố tự replay sau restart |
| Điều chuyển lấy/nhận/cất và các workflow generic còn lại | Hook hiện có bảo toàn danh tính lệnh trước dispatch; API giữ contract riêng của workflow | Không bổ sung replay chung. Nếu chỉ còn metadata khi mở lại, tiếp tục chặn để đối soát server; không xóa marker dựa trên TTL, cảnh báo đã đọc hay một lần GET |

Nguồn đối chiếu: các API/hook trong Mobile; BE `CreateDraftReceiptFromImportCommandHandler`, `ResolvePendingGoodsReceiptCommandHandler`, `ManageMyReturnWorkCommandHandler`, `RecordReturnedGoodsReceiptCommandHandler`, `ConfirmSupplierReturnDeliveryCommandHandler`. Chỉ đọc code BE; không sửa/chạy DB hoặc migration.

## Kiểm chứng tự động và giới hạn

- 372/372 scripted tests đạt; TypeScript và Expo lint đạt. Đây là unit/hook/component tests với mock native/storage/network, không phải kiểm thử điện thoại hay E2E deploy.
- Bổ sung regression cho debounce, hydration/reset, bỏ nháp khi còn timer/queued write, scope/phiên đăng nhập, ghim version, lỗi lưu, giới hạn 12 bản, TTL/pending, schema nhập thiếu, dòng gom chưa hoàn tất và chủ động dùng kế hoạch.
- Probe JSON 10/100/500 dòng OCR: mẫu 10 dòng 2.485 ký tự lưu/đọc đủ; mẫu 100 dòng 24.267 và 500 dòng 121.467 ký tự bị từ chối có thông báo theo giới hạn hiện có. Serialize ở lần kiểm tra ghi nhận lần lượt khoảng 0,032 / 0,099 / 0,453 ms. Không phải benchmark native SecureStore; không suy ra hiệu năng điện thoại từ số này. Log: `outputs/mobile-draft-implementation-tests.log` trong workspace cha.
- GitNexus đánh dấu phạm vi CRITICAL vì hook dùng chung nối nhiều workflow. Đã kiểm tra callers trực tiếp và regression toàn bộ; mức này mô tả phạm vi, không phải bằng chứng đã có lỗi nghiệp vụ. File mới cũng được đọc/test trực tiếp vì chưa có trong index cũ.
- Không đổi API tồn kho, quy tắc nhập/xuất/cất, phân quyền hoặc approval. Không commit, push, PR hay deploy trong lượt triển khai này.

## Nghiệm thu trên điện thoại — chưa chạy

1. OCR: sửa mã/header, để một dòng chưa ghép, nhập ngày/số chưa đủ; chờ lưu, xuống nền, đóng/mở app và mở đúng import. Khôi phục đúng nội dung; không tự tạo nháp/gửi duyệt. Kiểm tra chọn lại điểm chờ cất và bổ sung ảnh.
2. Khách trả/NCC: nhập dở, khôi phục; quét lại bắt buộc. Đổi phân công/version không gửi được dữ liệu cũ. Chủ động tải lại sau xác nhận bỏ nội dung không làm bản cũ quay lại.
3. Xuất gom: có một dòng đã gom và một dòng đang nhập; đóng/mở, khôi phục cả hai, không cộng hai lần; vẫn phải quét lại. Thử cả lượt chưa gom dòng nào.
4. Điều chuyển: phục hồi vị trí nhận, hàng hỏng và vị trí thực cất; vị trí không còn hợp lệ phải chọn lại, không tự chọn thay thế. Kiểm tra hàng tốt/hỏng/thiếu và lựa chọn giữ ở khu nhận.
5. Mất mạng trước gửi, trong khi gửi và sau server commit; giữ đúng pending, không sinh lệnh mới. Thử logout riêng và kiểm tra giới hạn xóa storage đã nêu.
6. Đủ 12 bản, storage lỗi/phiếu quá lớn; kiểm tra thông báo, chọn bỏ đúng bản và giữ pending. Nhập số trên thiết bị nhỏ/font lớn, cảm nhận độ phản hồi và đo SecureStore thực tế trước khi kết luận hiệu năng.

Không coi browser build Mobile là nghiệm thu native: adapter web hiện dùng sessionStorage và mất khi đóng tab. Phần lưu bền của web chính thức chưa triển khai.
