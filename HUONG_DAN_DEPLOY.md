# Hướng dẫn đưa hệ thống lên Internet (VPS + tên miền)

Toàn bộ việc cài đặt đã được viết thành script trong thư mục `deploy/`. Bạn chỉ cần
thuê VPS, mua tên miền và chạy 3 lệnh.

## 1. Thuê VPS và mua tên miền

| Cần | Gợi ý | Chi phí tham khảo |
|---|---|---|
| VPS Ubuntu 22.04 / 24.04, **tối thiểu 2 GB RAM**, 2 CPU, 25 GB SSD | Vietnix, AZDIGI, BizFly Cloud, DigitalOcean, Vultr | 120–250 nghìn/tháng |
| Tên miền | Mắt Bão, PA Việt Nam, Tenten (.vn) · Namecheap, Cloudflare (.com) | .com ~300 nghìn/năm · .vn ~750 nghìn/năm |

Sau khi mua, vào trang quản lý tên miền, tạo **2 bản ghi DNS** trỏ về IP của VPS:

| Loại | Tên | Giá trị |
|---|---|---|
| A | `@` | IP của VPS |
| A | `www` | IP của VPS |

Đợi 5–30 phút cho DNS cập nhật (kiểm tra: `ping tenmien.vn` ra đúng IP VPS).

## 2. Đóng gói dữ liệu thật (trên máy Windows đang có XAMPP)

MySQL trong XAMPP phải đang bật. Mở PowerShell tại thư mục dự án:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\dong-goi-du-lieu.ps1
```

Kết quả: `deploy\goi\deploy-goi.zip` gồm CSDL, ảnh khuôn mặt, mô hình AI, cấu hình
email/VietQR. **File này chứa dữ liệu khách hàng — không gửi lên GitHub** (đã có sẵn
trong `.gitignore`).

## 3. Gửi gói lên VPS và chạy cài đặt

```powershell
scp deploy\goi\deploy-goi.zip root@IP_VPS:/root/
scp deploy\cai-dat-vps.sh root@IP_VPS:/root/
ssh root@IP_VPS
```

Trên VPS:

```bash
bash /root/cai-dat-vps.sh tenmien.vn email-cua-ban@gmail.com
```

Script tự làm: cài Node 24, MariaDB, nginx, Python + dịch vụ AI, pm2; tạo tài khoản
CSDL riêng với mật khẩu ngẫu nhiên; nạp dữ liệu; tạo `.env` production
(`NODE_ENV=production`, `SESSION_SECRET` ngẫu nhiên, tắt thanh toán giả lập); xin
chứng chỉ HTTPS miễn phí; bật tường lửa; sao lưu CSDL mỗi đêm lúc 2:00 (giữ 14 ngày,
tại `/var/backups/nhahang`). Mất khoảng 10–15 phút.

Xong thì mở `https://tenmien.vn`.

## 4. Việc phải làm ngay sau khi lên

1. **Đổi mật khẩu các tài khoản nhân viên đang dùng `123456`.**
2. Kiểm tra cấu hình tài khoản ngân hàng nhận tiền VietQR.
3. In lại mã QR dán bàn (địa chỉ đã đổi sang tên miền mới).
4. Thử gửi email quên mật khẩu.

## Vận hành hằng ngày

| Việc | Lệnh (trên VPS, quyền root) |
|---|---|
| Cập nhật code mới từ GitHub | `bash /home/nhahang/app/deploy/cap-nhat.sh` |
| Xem log web | `sudo -u nhahang pm2 logs nhahang` |
| Khởi động lại web | `sudo -u nhahang pm2 restart nhahang` |
| Sao lưu ngay | `/usr/local/bin/nhahang-sao-luu` |
| Mật khẩu CSDL | `cat /root/.nhahang_db_pass` |

## Ghi chú kỹ thuật

- Web chạy cổng 3000 (chỉ nội bộ), nginx nhận 80/443 và chuyển vào. `TRUST_PROXY`
  để trống vì nginx chạy cùng máy.
- Cookie phiên tự gắn `Secure` qua HTTPS; phiên lưu trong bảng `phien_dang_nhap`.
- Web chỉ chạy **1 tiến trình** (Socket.IO và các tác vụ nền giữ trạng thái trong bộ
  nhớ) — muốn chịu tải lớn hơn thì nâng cấu hình VPS, không bật cluster.
- Nhánh được deploy mặc định là `main` (nhánh gộp code của cả nhóm); muốn chạy thử nhánh khác thì `NHANH=<tên nhánh> bash cai-dat-vps.sh ...`.
- VPS đã cài theo nhánh cũ (ví dụ `doan`): chuyển một lần bằng `sudo -u nhahang git -C /home/nhahang/app fetch origin main && sudo -u nhahang git -C /home/nhahang/app checkout main`, rồi chạy `cap-nhat.sh`.

## ML service trên Railway (dự báo, gợi ý món, chatbot, khuôn mặt)

ML service (Python FastAPI, thư mục `ml_service/`) chạy thành **một service riêng**,
cùng repo GitHub, build bằng `ml_service/Dockerfile`. Web Node gọi nó qua mạng nội bộ
của Railway, không cần mở ra Internet.

1. Trong project Railway: **+ Add → GitHub Repo →** chọn repo `RestaurantSystem` lần nữa.
   Đổi tên service mới thành `ml-service` (Settings → tên ở đầu trang).
2. Service `ml-service` → **Variables → Raw Editor**, dán:
   ```
   RAILWAY_DOCKERFILE_PATH=ml_service/Dockerfile
   PORT=8000
   DB_HOST=${{MySQL.MYSQLHOST}}
   DB_PORT=${{MySQL.MYSQLPORT}}
   DB_USER=${{MySQL.MYSQLUSER}}
   DB_PASS=${{MySQL.MYSQLPASSWORD}}
   DB_NAME=gs_restaurant
   ```
3. (Nên làm) `ml-service` → **Settings → Watch Paths**: `ml_service/**` — chỉ build lại
   khi thư mục ML đổi.
4. Service web `RestaurantSystem` → **Variables**, thêm:
   ```
   ML_SERVICE_URL=http://ml-service.railway.internal:8000
   ```
   (tên trước `.railway.internal` phải trùng tên service ML; xem ở `ml-service` →
   Settings → Networking → Private Networking). Biến này thắng giá trị
   `ml_service_url` lưu trong bảng `cau_hinh` (dữ liệu nhập từ máy luôn là 127.0.0.1).
5. Deploy cả hai. Kiểm tra log `ml-service` có dòng `Uvicorn running on http://0.0.0.0:8000`;
   trang quản trị Dự báo / Gợi ý món trên web không còn báo "ML service chưa chạy".

Ghi chú: image dùng `opencv-python-headless` (không cần thư viện đồ hoạ), mô hình khuôn
mặt ONNX tự tải lúc build. ML service tốn thêm RAM (~300–500 MB) — để ý mục Usage của
gói Railway.
