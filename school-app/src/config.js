import 'dotenv/config';

const need = k => {
  const v = process.env[k];
  if (!v) throw new Error(`Thiếu biến môi trường ${k} (xem .env.example)`);
  return v;
};

function parseMqttDeviceMap(raw) {
  if (!raw) return {};
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error('MQTT_DEVICE_MAP phải là JSON hợp lệ');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('MQTT_DEVICE_MAP phải là một object JSON');
  }
  for (const [deviceId, topicId] of Object.entries(value)) {
    if (!/^[1-9]\d*$/.test(deviceId) || typeof topicId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(topicId)) {
      throw new Error('MQTT_DEVICE_MAP cần ánh xạ ID số sang ID topic hợp lệ');
    }
  }
  return value;
}

// Service account Firebase: dán nguyên JSON vào FIREBASE_SERVICE_ACCOUNT, hoặc mã hóa base64 vào FIREBASE_SERVICE_ACCOUNT_B64.
function readFirebaseServiceAccount() {
  const b64 = (process.env.FIREBASE_SERVICE_ACCOUNT_B64 || '').trim();
  const raw = b64 ? Buffer.from(b64, 'base64').toString('utf8') : (process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
  if (!raw) return '';
  try {
    const j = JSON.parse(raw);
    if (!j.project_id || !j.client_email || !j.private_key) throw new Error('thiếu project_id/client_email/private_key');
  } catch (e) {
    throw new Error(`FIREBASE_SERVICE_ACCOUNT không hợp lệ: ${e.message}`);
  }
  return raw;
}

export const config = {
  firebase: { serviceAccount: readFirebaseServiceAccount() },
  port: Number(process.env.PORT || 4000),
  env: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production',
  trustProxy: Number(process.env.TRUST_PROXY || 0),
  corsOrigins: (process.env.CORS_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean),
  tz: process.env.SCHOOL_TZ || 'Asia/Ho_Chi_Minh',
  emailDomain: process.env.EMAIL_DOMAIN || 'school.local',
  semester: Number(process.env.CURRENT_SEMESTER || 1),
  mqtt: {
    url: (process.env.MQTT_URL || '').trim(),
    username: process.env.MQTT_USERNAME || '',
    password: process.env.MQTT_PASSWORD || '',
    baseTopic: (process.env.MQTT_BASE_TOPIC || '').trim().replace(/\/+$/, ''),
    deviceMap: parseMqttDeviceMap(process.env.MQTT_DEVICE_MAP || ''),
  },
  supabase: {
    url: need('SUPABASE_URL'),
    anonKey: need('SUPABASE_ANON_KEY'),
    serviceKey: need('SUPABASE_SERVICE_ROLE_KEY'),
  },
};

if (config.isProd) {
  const { url, username, password, baseTopic } = config.mqtt;
  if (!url || !username || !password || !baseTopic) {
    throw new Error('Production cần MQTT_URL, MQTT_USERNAME, MQTT_PASSWORD và MQTT_BASE_TOPIC');
  }
  if (!url.startsWith('mqtts://')) {
    throw new Error('Production chỉ chấp nhận broker MQTT có TLS (mqtts://)');
  }
}

if (config.mqtt.baseTopic && !/^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/.test(config.mqtt.baseTopic)) {
  throw new Error('MQTT_BASE_TOPIC chỉ được chứa chữ, số, dấu chấm, gạch ngang, gạch dưới và dấu /');
}
