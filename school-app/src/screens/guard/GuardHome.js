import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Hero } from '../../components/Hero';
import { Body, Over } from '../../components/Layout';
import { BadgeTiles } from '../../components/BadgeTiles';
import { Loading, ErrorBox } from '../../components/AsyncStates';
import { useHardwareBack } from '../../hooks/useHardwareBack';
import { useAsync } from '../../hooks/useAsync';
import { useDevices } from '../../hooks/useDevices';
import { DEV } from '../../data/mock';
import { api } from '../../lib/api';
import { GuardVisitors } from './GuardVisitors';
import { GuardIncident } from './GuardIncident';
import { GuardEmergency } from './GuardEmergency';
import { s } from '../../styles';
import { C } from '../../theme';
import { fmtWhen } from '../../lib/db';

export function GuardHome({ onLogout, go, profile }) {
  const [view, setView] = useState('home');
  const { areas, loading: devLoading, error: devError, reload: devReload, turnOffAll } = useDevices();
  const iot = useAsync(() => api('/guard/iot'));
  const { data, loading, error, reload } = useAsync(async () => {
    const [inside, open] = await Promise.all([
      api('/guard/visitors', { query: { filter: 'in', limit: 200 } }),
      api('/guard/incidents', { query: { resolved: 'false', limit: 200 } }),
    ]);
    return { inside: inside.length, open: open.length };
  });
  const back = useCallback(() => { setView('home'); reload(); }, [reload]);
  useHardwareBack(view !== 'home', back);
  useEffect(() => {
    if (view !== 'home') return undefined;
    const timer = setInterval(iot.reload, 15000);
    return () => clearInterval(timer);
  }, [view, iot.reload]);

  const count = k => (areas || []).filter(a => a.dev[k]).length;
  const allOff = (k, label) =>
    Alert.alert(`Tắt tất cả ${label}?`, 'Thao tác áp dụng cho mọi khu vực.', [
      { text: 'Hủy', style: 'cancel' },
      { text: 'Tắt', onPress: () => turnOffAll(k) },
    ]);

  if (view === 'visitors') return <GuardVisitors profile={profile} onBack={back} />;
  if (view === 'incident') return <GuardIncident profile={profile} onBack={back} />;
  if (view === 'emergency') return <GuardEmergency onBack={back} />;

  const inside = data?.inside ?? 0;
  const open = data?.open ?? 0;
  const iotState = iot.data?.status?.payload?.state;
  const iotStatus = !iot.data?.mqtt_configured
    ? 'Chưa cấu hình MQTT'
    : iotState === 'online' ? 'ESP32 đang kết nối' : iotState === 'offline' ? 'ESP32 ngoại tuyến' : 'Chưa nhận trạng thái';
  const sensorLabels = { temperature: 'Nhiệt độ', humidity: 'Độ ẩm', gas: 'Gas', light: 'Ánh sáng', co2: 'CO₂', motion: 'Chuyển động', motion201: 'Có người P.201', motion202: 'Có người P.202', motionLab: 'Có người P.Tin học', fridgeOpen: 'Cửa tủ' };
  return (
    <Body>
      <Hero name={profile.full_name} sub="Bảo vệ" onLogout={onLogout} />
      <Over>
        {((loading && !data) || (devLoading && !areas)) && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}
        {devError && <ErrorBox message={devError} onRetry={devReload} />}
        {iot.error && <ErrorBox message={iot.error} onRetry={iot.reload} />}
        <View style={[s.card, { gap: 8 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={s.h2}>ESP32 / Wokwi</Text>
            <Text style={{ color: iotState === 'online' ? '#157347' : C.muted, fontWeight: '700', fontSize: 12 }}>{iotStatus}</Text>
          </View>
          {iot.data?.sensors && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {Object.entries(iot.data.sensors).map(([key, value]) => (
                <Text key={key} style={[s.mut, { backgroundColor: C.soft, paddingHorizontal: 9, paddingVertical: 6, borderRadius: 12 }]}>
                  {sensorLabels[key] || key}: {typeof value === 'boolean' ? (value ? 'Có' : 'Không') : value}
                  {key === 'temperature' ? '°C' : key === 'humidity' ? '%' : key === 'co2' ? ' ppm' : ''}
                </Text>
              ))}
            </View>
          )}
          {iot.data?.sensors_at && <Text style={s.mut}>Cảm biến cập nhật {fmtWhen(iot.data.sensors_at)}</Text>}
          {iot.data?.door && <Text style={s.mut}>Cửa tủ: {iot.data.door.open ? 'Đang mở' : 'Đang đóng'}</Text>}
          {iot.data?.lock && <Text style={s.mut}>Cửa chính: {iot.data.lock.locked ? 'Đã khóa' : 'Đang mở khóa'}</Text>}
          {iot.data?.access?.slice(0, 2).map((event, index) => (
            <Text key={`${event.created_at}-${index}`} style={s.mut}>
              {event.granted ? 'Thẻ được cho phép' : 'Thẻ bị từ chối'}
              {event.name ? ` · ${event.name}` : ''} · {fmtWhen(event.created_at)}
            </Text>
          ))}
          {!iot.data?.sensors && !iot.data?.door && !iot.data?.lock && !iot.data?.access?.length && iot.data?.mqtt_configured && (
            <Text style={s.mut}>Đang chờ dữ liệu cảm biến hoặc sự kiện quét thẻ.</Text>
          )}
        </View>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          {Object.entries(DEV).map(([k, [label]]) => (
            <View key={k} style={[s.card, { flex: 1 }]}>
              <Text style={s.mut}>{label} đang bật</Text>
              <Text style={{ fontSize: 26, fontWeight: '700', color: C.primary }}>{areas ? count(k) : '–'}</Text>
            </View>
          ))}
        </View>

        <TouchableOpacity activeOpacity={0.85} onPress={() => setView('visitors')}
          style={[s.card, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
          <View style={[s.tileIc, { backgroundColor: C.soft }]}><Ionicons name="walk-outline" size={22} color={C.primary} /></View>
          <View style={{ flex: 1 }}>
            <Text style={s.mut}>Khách trong trường</Text>
            <Text style={s.h2}>{data ? `${inside} người đang ở trong` : '–'}</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={C.muted} />
        </TouchableOpacity>

        <BadgeTiles items={[
          ['bulb-outline', 'Tắt tất cả đèn', C.warm, () => allOff('light', 'đèn')],
          ['aperture-outline', 'Tắt tất cả quạt', C.soft, () => allOff('fan', 'quạt')],
          ['snow-outline', 'Tắt điều hòa', C.warm, () => allOff('ac', 'điều hòa')],
          ['list-outline', 'Xem thiết bị', C.soft, () => go(1)],
          ['walk-outline', 'Nhật ký khách', C.warm, () => setView('visitors'), inside],
          ['warning-outline', 'Báo cáo sự cố', C.soft, () => setView('incident'), open],
          ['shield-checkmark-outline', 'Tuần tra', C.warm, () => go(2)],
          ['call-outline', 'Số khẩn cấp', C.soft, () => setView('emergency')],
        ]} />
      </Over>
    </Body>
  );
}
