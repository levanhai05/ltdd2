function parseObject(payload, label) {
  let value;
  try {
    value = JSON.parse(payload.toString('utf8'));
  } catch {
    throw new Error(`${label} phải là JSON hợp lệ`);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} phải là một object JSON`);
  }
  return value;
}

export function decodeMqttMessage(topic, payload, baseTopic) {
  const prefix = `${baseTopic}/`;
  if (!topic.startsWith(prefix)) throw new Error('Topic không thuộc thiết bị đã cấu hình');

  const path = topic.slice(prefix.length);
  if (path === 'sensors') {
    const raw = parseObject(payload, 'Dữ liệu cảm biến');
    const sensors = {};
    for (const key of ['temperature', 'humidity', 'gas', 'light', 'co2']) {
      if (raw[key] !== undefined) {
        if (typeof raw[key] !== 'number' || !Number.isFinite(raw[key])) {
          throw new Error(`Giá trị ${key} phải là số`);
        }
        sensors[key] = raw[key];
      }
    }
    for (const key of ['motion', 'motion201', 'motion202', 'motionLab', 'fridgeOpen']) {
      if (raw[key] !== undefined) {
        if (typeof raw[key] !== 'boolean') throw new Error(`Giá trị ${key} phải là boolean`);
        sensors[key] = raw[key];
      }
    }
    if (!Object.keys(sensors).length) throw new Error('Không có trường cảm biến được hỗ trợ');
    return { kind: 'sensor', payload: sensors };
  }

  if (path === 'rfid') {
    const raw = parseObject(payload, 'Sự kiện RFID');
    const uid = typeof raw.uid === 'string' ? raw.uid.trim() : '';
    if (!uid || uid.length > 64 || typeof raw.granted !== 'boolean') {
      throw new Error('Sự kiện RFID cần uid và granted hợp lệ');
    }
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 100) : '';
    return { kind: 'rfid', payload: { uid, granted: raw.granted, ...(name ? { name } : {}) } };
  }

  if (path === 'status') {
    const text = payload.toString('utf8').trim();
    let value = text;
    try {
      value = JSON.parse(text);
    } catch {
      // Firmware may publish plain text such as "online Wokwi-ESP32".
    }
    const rawState = typeof value === 'string' ? value : value?.state ?? value?.status;
    const state = typeof rawState === 'string' ? rawState.trim().toLowerCase().split(/\s+/)[0] : '';
    if (state !== 'online' && state !== 'offline') throw new Error('Trạng thái phải là online hoặc offline');
    return { kind: 'status', payload: { state } };
  }

  const stateMatch = /^state\/([A-Za-z0-9_-]+)$/.exec(path);
  if (stateMatch) {
    const raw = parseObject(payload, 'Trạng thái thiết bị');
    const topicDeviceId = stateMatch[1];
    if (typeof raw.doorOpen === 'boolean') {
      return { kind: 'door', payload: { open: raw.doorOpen } };
    }
    if (typeof raw.locked === 'boolean') {
      return { kind: 'lock', payload: { locked: raw.locked } };
    }
    const isOn = raw.is_on ?? raw.on;
    if (!/^\d+$/.test(topicDeviceId) && !/^[A-Za-z]+[A-Za-z0-9_-]*$/.test(topicDeviceId)) {
      throw new Error('ID thiết bị không hợp lệ');
    }
    if (typeof isOn !== 'boolean') throw new Error('Trạng thái thiết bị cần on, is_on, locked hoặc doorOpen dạng boolean');
    return { kind: 'device-state', topicDeviceId, isOn };
  }

  throw new Error('Topic MQTT không được hỗ trợ');
}

export function resolveMqttDeviceId(deviceId, deviceMap) {
  const id = String(deviceId);
  if (!Object.keys(deviceMap).length) return id;
  return Object.prototype.hasOwnProperty.call(deviceMap, id) ? deviceMap[id] : null;
}

export function resolveDatabaseDeviceId(topicDeviceId, deviceMap) {
  if (!Object.keys(deviceMap).length) {
    const id = Number(topicDeviceId);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }
  const entry = Object.entries(deviceMap).find(([, mappedId]) => mappedId === topicDeviceId);
  return entry ? Number(entry[0]) : null;
}
