# LTDD2 - School App

Ứng dụng quản lý trường học trên di động (React Native / Expo) kèm backend Node.js và mô-đun IoT (ESP32 + MQTT) để điều khiển thiết bị như điều hòa trong lớp học.

## Cấu trúc repo

```
ltdd2/
├── school-app/       # Ứng dụng di động (Expo / React Native)
├── school-backend/   # API server (Node.js) + MQTT + push notification
├── sketch_dec9a/     # Firmware ESP32 (Arduino / Wokwi)
├── render.yaml       # Cấu hình deploy backend lên Render
└── .github/workflows # CI/CD (kiểm tra build, deploy Render, build APK bằng EAS)
```

## Tính năng

- Đăng nhập theo vai trò: **Admin, Giáo viên, Phụ huynh, Học sinh, Bảo vệ**
- Thời khóa biểu, điểm số, điểm danh, bài tập, thông báo, nhắn tin
- Phụ huynh: xin nghỉ học, học phí, xe buýt, liên hệ giáo viên
- Bảo vệ: khách ra vào, tuần tra, sự cố, khẩn cấp, quản lý thiết bị
- Điều khiển thiết bị IoT qua MQTT (ví dụ đặt nhiệt độ điều hòa)
- Thông báo đẩy (push notification)

## Công nghệ

| Phần | Công nghệ |
|------|-----------|
| App | React Native, Expo, EAS Build |
| Backend | Node.js, Express, Supabase (PostgreSQL), MQTT |
| IoT | ESP32, PubSubClient (MQTT), mô phỏng trên Wokwi |
| Deploy | Render (Docker), GitHub Actions |

## Chạy dự án

### 1. Cơ sở dữ liệu (Supabase)

1. Tạo project trên [Supabase](https://supabase.com).
2. Chạy lần lượt trong SQL Editor:
   - `school-app/supabase/schema.sql`
   - `school-app/supabase/seed.sql` (dữ liệu mẫu)
   - `school-backend/sql/001_missing_tables.sql`
   - `school-backend/sql/002_iot_mqtt.sql`
   - `school-backend/sql/003_push_tokens.sql`

### 2. Backend

```bash
cd school-backend
cp .env.example .env     # điền các giá trị thật vào .env
npm install
npm start
```

Các biến môi trường cần điền (xem đầy đủ trong `.env.example`): thông tin Supabase, cấu hình MQTT broker, khóa bí mật cho JWT.

> Không commit file `.env`.

Chạy test:

```bash
npm test
```

### 3. Ứng dụng di động

```bash
cd school-app
npm install
npx expo start
```

Quét mã QR bằng Expo Go, hoặc chạy trên máy ảo Android/iOS.

Địa chỉ backend cấu hình trong `school-app/src/config.js`. Nếu chạy backend trên máy cá nhân, dùng IP LAN của máy thay vì `localhost`.

Build APK:

```bash
npx eas build -p android --profile preview
```

### 4. Firmware ESP32

1. Mở `sketch_dec9a/sketch_dec9a.ino` bằng Arduino IDE hoặc Wokwi.
2. Điền thông tin WiFi và MQTT broker của bạn ở đầu file:
   ```cpp
   const char* WIFI_SSID = "YOUR_WIFI_SSID";
   const char* WIFI_PASS = "YOUR_WIFI_PASSWORD";
   const char* MQTT_PASS = "YOUR_MQTT_PASSWORD";
   ```
3. Nạp lên board ESP32.

## Deploy

- **Backend:** push lên `main`, GitHub Actions gọi deploy lên Render (xem `render.yaml` và `school-backend/Dockerfile`). Biến môi trường được đặt trong dashboard Render.
- **App:** build bằng EAS (`eas build`).

## Bảo mật

- Không đưa `.env`, `google-services.json`, mật khẩu WiFi/MQTT thật vào repo.
- Dùng biến môi trường hoặc EAS Secrets cho thông tin nhạy cảm.

## Tác giả

Bài tập lớn môn Lập trình di động 2.
