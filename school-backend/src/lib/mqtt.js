import mqtt from 'mqtt';
import { config } from '../config.js';
import { admin } from './supabase.js';
import { unwrap } from './db.js';
import {
  decodeMqttMessage,
  resolveDatabaseDeviceId,
  resolveMqttDeviceId,
} from './mqtt-protocol.js';
import { pushToRole } from './push.js';

let client = null;
const KIND_VN = { light: 'đèn', fan: 'quạt', ac: 'máy lạnh' };
const lastNotified = new Map();

// Báo cho bảo vệ khi thiết bị đổi trạng thái do phần cứng (ESP32) gửi lên
function notifyDeviceChange(deviceId, before, isOn) {
  const now = Date.now();
  if (now - (lastNotified.get(deviceId) || 0) < 3000) return;   // chống báo dồn khi công tắc nhấp nháy
  lastNotified.set(deviceId, now);
  const room = before.areas?.name || 'Khu vực';
  const what = KIND_VN[before.kind] || 'thiết bị';
  pushToRole(['guard'], {
    title: `${room}: ${what} ${isOn ? 'đã bật' : 'đã tắt'}`,
    body: `${isOn ? 'Bật' : 'Tắt'} ${what} tại ${room}`,
    data: { type: 'device', device_id: deviceId, is_on: isOn },
  });
}
const reportedErrors = new Map();

function logMessageError(topic, error) {
  const key = `${topic}:${error.message}`;
  const now = Date.now();
  if (now - (reportedErrors.get(key) || 0) < 60_000) return;
  reportedErrors.set(key, now);
  if (reportedErrors.size > 100) reportedErrors.clear();
  console.error(`[MQTT] Bỏ qua thông điệp không xử lý được (${topic}):`, error.message);
}

export function isMqttConfigured() {
  return Boolean(config.mqtt.url && config.mqtt.baseTopic);
}

async function handleMessage(topic, payload) {
  if (payload.length > 4096) throw new Error('Thông điệp MQTT vượt quá 4 KB');
  const event = decodeMqttMessage(topic, payload, config.mqtt.baseTopic);
  if (event.kind === 'device-state') {
    const deviceId = resolveDatabaseDeviceId(event.topicDeviceId, config.mqtt.deviceMap);
    if (!deviceId) return;
    const before = unwrap(await admin.from('devices')
      .select('is_on, kind, areas(name)').eq('id', deviceId).maybeSingle());
    const rows = unwrap(await admin.from('devices')
      .update({ is_on: event.isOn })
      .eq('id', deviceId)
      .select('id'));
    if (!rows.length) logMessageError(topic, new Error('Không tìm thấy thiết bị đã ánh xạ cho topic state'));
    // Chỉ báo khi trạng thái thật sự đổi (lệnh từ app đã ghi DB trước nên ESP32 phản hồi lại sẽ không báo)
    else if (before && before.is_on !== event.isOn) notifyDeviceChange(deviceId, before, event.isOn);
    return;
  }

  if (event.kind === 'door' || event.kind === 'lock') {
    unwrap(await admin.from('iot_latest').upsert({
      kind: event.kind,
      payload: event.payload,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'kind' }));
    return;
  }

  if (event.kind === 'rfid') {
    unwrap(await admin.from('iot_events').insert({
      kind: event.kind,
      payload: event.payload,
    }));
    return;
  }

  unwrap(await admin.from('iot_latest').upsert({
    kind: event.kind,
    payload: event.payload,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'kind' }));
}

export async function publishDeviceCommand(deviceId, isOn) {
  if (!isMqttConfigured()) return false;
  const topicDeviceId = resolveMqttDeviceId(deviceId, config.mqtt.deviceMap);
  if (!topicDeviceId) return false;
  if (!client?.connected) throw new Error('MQTT chưa kết nối; chưa gửi được lệnh tới ESP32');

  const topic = `${config.mqtt.baseTopic}/cmd/${topicDeviceId}`;
  const message = JSON.stringify({ on: isOn });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Hết thời gian chờ gửi lệnh MQTT')), 5000);
    client.publish(topic, message, { qos: 1, retain: true }, error => {
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    });
  });
  return true;
}

export function startMqtt() {
  if (!isMqttConfigured()) {
    console.warn('[MQTT] Chưa cấu hình; điều khiển thiết bị chỉ cập nhật Supabase.');
    return { close: callback => callback?.() };
  }

  client = mqtt.connect(config.mqtt.url, {
    username: config.mqtt.username || undefined,
    password: config.mqtt.password || undefined,
    clientId: `school-backend-${process.pid}`,
    clean: true,
    keepalive: 30,
    reconnectPeriod: 3000,
    connectTimeout: 10_000,
  });

  client.on('connect', () => {
    const topics = [
      `${config.mqtt.baseTopic}/sensors`,
      `${config.mqtt.baseTopic}/rfid`,
      `${config.mqtt.baseTopic}/status`,
      `${config.mqtt.baseTopic}/state/+`,
    ];
    client.subscribe(topics, { qos: 1 }, error => {
      if (error) console.error('[MQTT] Không đăng ký được topic:', error.message);
      else console.info(`[MQTT] Đã kết nối và đăng ký ${topics.length} topic`);
    });
  });

  client.on('message', (topic, payload) => {
    handleMessage(topic, payload).catch(error => {
      logMessageError(topic, error);
    });
  });
  client.on('error', error => console.error('[MQTT] Lỗi kết nối:', error.message));

  return {
    close: callback => {
      const active = client;
      client = null;
      if (active) active.end(false, {}, callback);
      else callback?.();
    },
  };
}