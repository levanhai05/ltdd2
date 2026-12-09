import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { config } from '../config.js';
import { admin } from './supabase.js';

// Phải trùng CHANNEL_ID ở app (src/lib/push.js của FE)
const CHANNEL_ID = 'default';
const DEAD = new Set(['messaging/registration-token-not-registered', 'messaging/invalid-registration-token']);

let app = null;
export const pushEnabled = () => Boolean(config.firebase.serviceAccount);

function messaging() {
  if (!app) {
    app = getApps()[0] || initializeApp({ credential: cert(JSON.parse(config.firebase.serviceAccount)) });
  }
  return getMessaging(app);
}

// Rút gọn nội dung thông báo cho vừa khung hiển thị
export const clip = (text, n = 140) => {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};

// FCM chỉ nhận data dạng chuỗi
const strData = data => Object.fromEntries(
  Object.entries(data || {}).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]));

const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

// Gửi tới mọi thiết bị của các tài khoản userIds -> { sent, failed, removed } hoặc { error }
export async function sendPush(userIds, { title, body, data } = {}) {
  if (!pushEnabled()) return { sent: 0, failed: 0, error: 'Chưa cấu hình Firebase' };
  try {
    const ids = [...new Set(userIds || [])];
    if (!ids.length) return { sent: 0, failed: 0 };

    const tokens = [];
    for (const part of chunk(ids, 200)) {
      const { data: rows, error } = await admin.from('push_tokens').select('token').in('user_id', part);
      if (error) throw new Error(error.message);
      tokens.push(...rows.map(r => r.token));
    }
    if (!tokens.length) return { sent: 0, failed: 0 };

    let sent = 0, failed = 0;
    const dead = [];
    for (const part of chunk(tokens, 500)) {
      const res = await messaging().sendEachForMulticast({
        tokens: part,
        notification: { title, body },
        data: strData(data),
        android: { priority: 'high', notification: { channelId: CHANNEL_ID } },
      });
      sent += res.successCount;
      failed += res.failureCount;
      res.responses.forEach((r, i) => { if (!r.success && DEAD.has(r.error?.code)) dead.push(part[i]); });
    }
    // Token hết hạn / app đã gỡ: xóa để lần sau không gửi lại
    if (dead.length) await admin.from('push_tokens').delete().in('token', dead);
    return { sent, failed, removed: dead.length };
  } catch (e) {
    return { sent: 0, failed: 0, error: e.message };
  }
}

// Gửi nền: không bao giờ ném lỗi, không làm hỏng request chính
export function pushInBackground(userIds, payload) {
  if (!pushEnabled()) return;
  sendPush(userIds, payload)
    .then(out => { if (out.error) console.error('[push]', out.error); })
    .catch(e => console.error('[push]', e.message));
}

// Gửi tới mọi tài khoản đang hoạt động thuộc các vai trò roles (vd ['guard'])
export async function pushToRole(roles, payload) {
  if (!pushEnabled()) return;
  try {
    const { data, error } = await admin.from('profiles').select('id').eq('active', true).in('role', roles);
    if (error) throw new Error(error.message);
    pushInBackground(data.map(p => p.id), payload);
  } catch (e) {
    console.error('[push]', e.message);
  }
}
