import { Router } from 'express';
import { admin } from '../lib/supabase.js';
import { unwrap } from '../lib/db.js';
import { HttpError } from '../lib/errors.js';
import { parse, z } from '../lib/validate.js';
import { sendPush, pushEnabled } from '../lib/push.js';
import { authenticate } from '../middleware/auth.js';

const r = Router();
r.use(authenticate);

const tokenSchema = z.object({ token: z.string().trim().min(20).max(4096) });

// POST /api/push/token  { token, platform? }
// Một token chỉ thuộc về một tài khoản: đăng nhập tài khoản khác trên cùng máy sẽ chuyển token sang người đó.
r.post('/token', async (req, res) => {
  const b = parse(tokenSchema.extend({ platform: z.enum(['android', 'ios']).default('android') }), req.body);
  unwrap(await admin.from('push_tokens').upsert(
    { token: b.token, user_id: req.user.id, platform: b.platform, updated_at: new Date().toISOString() },
    { onConflict: 'token' }));
  res.json({ ok: true });
});

// DELETE /api/push/token  { token }   (gọi khi đăng xuất)
r.delete('/token', async (req, res) => {
  const b = parse(tokenSchema, req.body);
  unwrap(await admin.from('push_tokens').delete().eq('token', b.token).eq('user_id', req.user.id));
  res.json({ ok: true });
});

// POST /api/push/test  -> gửi thử một thông báo tới chính mình
r.post('/test', async (req, res) => {
  if (!pushEnabled()) throw new HttpError(503, 'Backend chưa cấu hình Firebase (FIREBASE_SERVICE_ACCOUNT)');
  const out = await sendPush([req.user.id], {
    title: 'Thông báo thử',
    body: 'Nếu bạn thấy dòng này trên điện thoại, FCM đã hoạt động.',
    data: { type: 'test' },
  });
  if (out.error) throw new HttpError(502, `Gửi thất bại: ${out.error}`);
  if (!out.sent && !out.failed) throw new HttpError(404, 'Thiết bị này chưa đăng ký nhận thông báo');
  res.json(out);
});

export default r;
