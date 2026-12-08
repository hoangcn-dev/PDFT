# PDF Dịch: build APK miễn phí bằng GitHub

Bạn không cần cài Android Studio. GitHub sẽ build APK giúp bạn, hoàn toàn miễn phí.

## Các bước (khoảng 5 phút)

1. Đăng nhập vào https://github.com. Nếu chưa có tài khoản thì tạo một tài khoản miễn phí.
2. Bấm **New repository**, đặt tên ví dụ `PdfDich`, chọn **Public** rồi bấm **Create repository**.
   Repo Public thì GitHub Actions không giới hạn số phút. Repo Private thì mỗi tháng được 2.000 phút miễn phí, vẫn dư dùng.
3. Trong repo vừa tạo, bấm **uploading an existing file**. Giải nén file zip ra máy, rồi **kéo toàn bộ nội dung bên trong thư mục `PdfDich`** vào trang upload. Phải gồm cả thư mục `.github`.
   - Trên Windows/macOS, thư mục `.github` có thể bị ẩn. Hãy bật "hiện file ẩn" trước khi kéo thả.
   - Nếu không kéo được `.github`, xem mục *Cách khác* ở dưới.
4. Bấm **Commit changes**.
5. Vào tab **Actions**. Workflow **Build APK** sẽ tự chạy, mất khoảng 3–5 phút. Khi có dấu ✅ thì bấm vào lần chạy đó.
6. Kéo xuống phần **Artifacts** và tải **PdfDich-apk**. Bạn sẽ nhận được file zip chứa `PdfDich.apk`.
7. Chép `PdfDich.apk` vào điện thoại rồi mở để cài. Nếu máy hỏi thì cho phép "Cài ứng dụng không rõ nguồn gốc".

### Cách khác nếu không upload được thư mục `.github`
Sau bước 4: vào **Add file → Create new file**, gõ tên file `.github/workflows/build.yml`, dán nội dung file `build.yml` trong zip vào, rồi bấm **Commit**.

## Cách dùng app
- **Mở PDF**: bấm biểu tượng thư mục, hoặc chọn "Mở bằng → PDF Dịch" từ trình quản lý file, Zalo, Gmail…
- **Bôi đen để dịch**: nhấn giữ một từ (kéo hai đầu để chọn cả đoạn), bản dịch sẽ hiện ở dưới. Nếu chọn một từ, app hiện thêm các nghĩa theo từ loại.
- **Tìm kiếm**: bấm kính lúp, dùng ▲▼ để nhảy giữa các kết quả.
- **Xoay ngang/dọc**: trang tự vừa màn hình. Dùng hai ngón tay để phóng to/thu nhỏ.
- **Menu ⋮**: chọn ngôn ngữ đích, bật/tắt tự động dịch, chế độ đọc ban đêm, nút thu phóng.
- App nhớ trang đang đọc của từng file và tự mở lại file gần nhất.

## Lưu ý
- Dịch dùng Google Translate (miễn phí, không cần key). Nếu bị lỗi, app tự chuyển sang MyMemory. **Cần có mạng khi dịch.**
- PDF dạng **ảnh scan** không có lớp chữ nên không bôi đen được. Chỉ PDF có chữ thật mới dịch được.
- Thư viện hiển thị PDF là Mozilla PDF.js (giấy phép Apache 2.0).
