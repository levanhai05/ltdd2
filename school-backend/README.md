# school-backend

Backend REST API (Node.js + Express 5) cho **school-app**. Dữ liệu và đăng nhập vẫn nằm trên **Supabase**
(PostgreSQL + Auth); server này đứng giữa app và Supabase, giữ `service_role key` và tự kiểm tra quyền.

```
App Expo  ──(Bearer access_token)──▶  school-backend  ──(service_role)──▶  Supabase (DB + Auth)
ESP32  ───────────────(MQTTS)──────▶  MQTT broker  ◀────(MQTTS)──────── school-backend
ESP32  ──────────(x-device-key)─────────────▶ school-backend (legacy REST IoT)
```

## 1. Cài đặt

1. Chạy trên Supabase SQL Editor theo thứ tự: `schema.sql` → `seed.sql` → `sql/001_missing_tables.sql` →
   **`sql/002_iot_mqtt.sql`** (bổ sung các bảng lưu trạng thái cảm biến, RFID và ESP32).
2. `cp .env.example .env` rồi điền `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
   (Supabase > Project Settings > API).
3. `npm install` rồi `npm run dev` (cần Node 20+). Kiểm tra: `GET http://localhost:4000/health`.

> `SUPABASE_SERVICE_ROLE_KEY` chỉ để ở server. Đừng đưa vào `.env` của app Expo và đừng commit lên git.

## 2. Xác thực

- `POST /api/auth/login {username, password}` → `{session:{access_token, refresh_token,...}, profile}`
- Mọi API khác gửi header `Authorization: Bearer <access_token>`.
- Nếu app vẫn đăng nhập bằng `supabase.auth` như hiện nay thì token đó dùng được luôn, không cần đổi màn Login.
- Tài khoản bị khóa (`profiles.active = false`) bị chặn ngay ở API (có cache tối đa 10 giây) và bị ban trên Supabase Auth.

## 3. Danh sách API

| Nhóm | Endpoint | Quyền |
|---|---|---|
| Auth | `POST /auth/login`, `POST /auth/refresh`, `GET /auth/me`, `POST /auth/change-password` | — / đã đăng nhập |
| Admin | `GET /admin/users`, `POST /admin/users`, `PATCH /admin/users/:id/active`, `POST /admin/users/:id/reset-password` | admin |
| | `GET /admin/summary`, `GET /admin/stats/attendance`, `GET /admin/logs`, `PATCH /admin/emergency-contacts/:id` | admin |
| | `GET /admin/users` nhận thêm `sort=recent` để lấy tài khoản mới cấp trước | admin |
| Thông báo | `GET /notices`, `GET /notices/sent`, `POST /notices`, `POST /notices/read` | đã đăng nhập (gửi: admin, teacher) |
| Tin nhắn | `GET /messages/contacts`, `GET /messages/recent`, `GET /messages/with/:userId`, `POST /messages` | parent, teacher |
| Phụ huynh | `GET /parent/student`, `schedule`, `grades`, `attendance`, `homework`, `fees`, `leaves`, `bus` | parent |
| | `PUT /parent/homework/:id`, `POST /parent/fees/:id/pay`, `POST /parent/fees/pay` (nhiều khoản), `POST /parent/leaves`, `DELETE /parent/leaves/:id` (đơn còn chờ), `PUT /parent/bus/ride` | parent |
| Giáo viên | `GET /teacher/teaching`, `GET /teacher/classes/:classId/roster`, `PUT .../attendance`, `GET .../grades` | teacher |
| | `POST/PATCH/DELETE /teacher/grades`, `GET/POST/PATCH/DELETE /teacher/homework`, `GET /teacher/homework/:id/submissions` | teacher |
| | `GET /teacher/leaves`, `PATCH /teacher/leaves/:id` (chỉ GVCN) | teacher |
| Bảo vệ | `GET/POST /guard/visitors`, `PATCH /guard/visitors/:id/checkout`, `GET/POST/PATCH /guard/incidents` | guard, admin |
| | `GET /guard/patrol/checkpoints`, `GET /guard/patrol/logs` (`?recent=true&limit=10` để xem các lượt gần nhất),  `POST /guard/patrol`, `GET /guard/emergency-contacts` | guard, admin |
| Thiết bị | `GET /devices`, `PATCH /devices/:id`, `POST /devices/turn-off` | đọc: mọi vai trò; ghi: guard, admin |
| IoT (ESP32) | `GET /iot/state`, `POST /iot/state` (header `x-device-key`) | thiết bị |
| IoT (MQTT) | `GET /guard/iot`; bridge MQTT nhận cảm biến/RFID/trạng thái/cửa/khóa và gửi lệnh thiết bị | guard, admin |

Lỗi trả về dạng `{ "error": "thông báo", "details": ... }` với mã HTTP tương ứng (400, 401, 403, 404, 409...).

## 4. Nối app Expo vào backend

Thêm vào `.env` của app: `EXPO_PUBLIC_API_URL=http://<IP máy chạy server>:4000`
(máy ảo Android dùng `http://10.0.2.2:4000`; điện thoại thật dùng IP LAN của máy tính).

`src/lib/api.js`:

```js
import { supabase } from './supabase';

export async function api(path, { method = 'GET', body } = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(`${process.env.EXPO_PUBLIC_API_URL}/api${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error || `Lỗi ${res.status}`);
  return json;
}
```

Ví dụ thay trong `AdminCreate.js`:

```js
// trước: unwrap(await supabase.rpc('admin_create_user', {...}))
const r = await api('/admin/users', {
  method: 'POST',
  body: { role, full_name: name.trim(), phone: phone.trim() || null,
          student_code: role === 'parent' ? code.trim() || null : null },
});
```

**Trạng thái hiện tại:** toàn bộ màn hình của app đã gọi qua backend (file `src/lib/api.js`), kể cả đăng nhập
(`POST /auth/login` rồi `supabase.auth.setSession`). App chỉ còn dùng Supabase trực tiếp cho **phiên đăng nhập (làm mới token)**
và **Realtime** (tin nhắn, thiết bị).

## 5. Lưu ý

- Server dùng `service_role` nên **bỏ qua RLS**: quyền được kiểm tra trong code (`requireRole`, `getStudentOf`,
  `teacherScope`...). Khi thêm route mới, luôn lọc theo người dùng hiện tại.
- Tin nhắn realtime: app vẫn có thể subscribe bảng `messages` / `devices` qua Supabase Realtime (RLS đã cho phép).
- Trigger `log_device_change` ghi nhật ký với `actor_id` rỗng khi thiết bị được đổi qua server (vì `auth.uid()` là null).
- Thanh toán học phí hiện chỉ đánh dấu "đã đóng"; khi tích hợp cổng thanh toán nên xử lý bằng webhook của cổng.
- Chưa có: push notification, upload file/ảnh, quên mật khẩu tự phục vụ (hiện admin cấp lại mật khẩu).
- Lệnh thiết bị từ màn bảo vệ gửi qua MQTT khi cấu hình broker; nếu chưa cấu hình, app báo rõ là thao tác mới chỉ lưu trên cloud.
- `PUT /teacher/classes/:classId/attendance`: không gửi `checkin_at` thì server ghi giờ hiện tại; gửi `checkin_at: null` thì không ghi giờ vào cổng (app dùng cách này để không ghi đè giờ quét cổng).
- Có kiểm thử đơn vị cho bộ giải mã MQTT (`npm test`); cần chạy migration và cấu hình broker/Supabase thật để kiểm tra tích hợp end-to-end.

## 6. MQTT cho ESP32/Wokwi và triển khai backend cloud

### Cấu hình broker

Tạo tài khoản/broker MQTT có TLS (ví dụ HiveMQ Cloud), tạo thông tin đăng nhập riêng và giới hạn quyền theo prefix của thiết bị. Không dùng `broker.hivemq.com` hoặc broker công cộng cho nghiệp vụ cổng/RFID: topic công khai có thể bị người khác đọc hoặc giả mạo.

Thêm các biến sau vào secret environment của backend (không commit vào `.env.example`, không đưa vào app Expo):

```env
MQTT_URL=mqtts://<cluster-cua-ban>:8883
MQTT_USERNAME=<broker-username>
MQTT_PASSWORD=<broker-password>
MQTT_BASE_TOPIC=smartoffice/<project-id-rieng>
```

### Topic và payload ESP32

Đặt cùng `MQTT_BASE_TOPIC` trong firmware:

| Topic | Chiều | Payload |
|---|---|---|
| `<base>/cmd/<device-id>` | backend → ESP32 | `{"on":true}` |
| `<base>/state/<device-id>` | ESP32 → backend | `{"on":true}` hoặc `{"is_on":false}` |
| `<base>/sensors` | ESP32 → backend | `{"temperature":26.5,"humidity":61,"gas":120,"motion":false}` |
| `<base>/rfid` | ESP32 → backend | `{"uid":"CARD-1","granted":true,"name":"Nhan vien"}` |
| `<base>/status` | ESP32 → backend | `online` / `offline` hoặc `{"state":"online"}` |

Theo mặc định, `device-id` là ID số trong bảng `devices`; dùng `MQTT_DEVICE_MAP` nếu ID firmware khác. Ví dụ với Wokwi hiện tại: `{"1":"d1","2":"d5"}`. ID không có trong map sẽ không được báo là đã gửi lệnh. Backend chỉ lưu trạng thái cảm biến được hỗ trợ, kết quả RFID (không trả UID thẻ về app), và trạng thái kết nối. App bảo vệ hiển thị dữ liệu mới nhất và tự làm mới mỗi 15 giây.

Backend cần quyền subscribe vào `sensors`, `rfid`, `status`, `state/+` và publish vào `cmd/+` dưới prefix riêng. Firmware cần publish trạng thái LWT `offline` và trạng thái `online` sau khi kết nối. Backend chỉ giữ bản cảm biến/trạng thái mới nhất; lịch sử RFID được lưu riêng.

### Đưa backend lên Render

Đã thêm `render.yaml` ở thư mục gốc dự án. Kết nối repository trong Render và tạo Blueprint; nếu repository của bạn chứa thêm thư mục bọc bên ngoài, chọn đúng đường dẫn Blueprint `ltdd2-main/render.yaml`. Blueprint dùng Singapore, Node 24, health check `/health` và gói trả phí nhỏ nhất để tiến trình MQTT không bị sleep. Render sẽ yêu cầu nhập các biến `sync: false` trong dashboard:

- `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
- `NODE_ENV=production`, `TRUST_PROXY=1`
- `MQTT_URL`, `MQTT_USERNAME`, `MQTT_PASSWORD`, `MQTT_BASE_TOPIC`
- Có thể đặt `MQTT_DEVICE_MAP` để ánh xạ ID database sang ID firmware.
- Render tự cấp `PORT`; có thể đặt `CORS_ORIGINS` nếu client web dùng API, mobile app không cần.

Production sẽ từ chối khởi động nếu thiếu MQTT/TLS credentials. Sau khi Render deploy thành công, kiểm tra `https://<backend-host>/health`, đặt `EXPO_PUBLIC_API_URL=https://<backend-host>` trong `school-app/.env` và build/restart Expo app. Chạy SQL migration `002_iot_mqtt.sql` trên đúng Supabase project trước khi gọi `GET /api/guard/iot`.

Workspace này chưa được nối Git remote/Render nên mình chưa thể tạo service hoặc kích hoạt chi phí. Sau khi đẩy mã lên repository, tạo Blueprint trong Render và nhập secrets trực tiếp tại đó; không gửi secret trong chat.
