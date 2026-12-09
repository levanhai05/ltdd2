import React from 'react';
import { View, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { s } from '../styles';
import { C } from '../theme';

// Giống firmware: đặt 25°C, bật khi có người và >= 26°C, tắt khi <= 24°C
export const AC_SETPOINT = 25;
export const AC_HYST = 1;
const ON_AT = AC_SETPOINT + AC_HYST;
const OFF_AT = AC_SETPOINT - AC_HYST;
const T_MIN = 20;
const T_MAX = 30;
const T_VALID_MIN = 10; // dữ liệu hợp lệ khi 10 < nhiệt độ < 44, ngoài khoảng này là lỗi dữ liệu
const T_VALID_MAX = 44;

// live = đã có ESP32 điều khiển thật (firmware hiện có d7 = ĐH 201, d8 = ĐH 202)
export const AC_ROOMS = [
    { id: 'r201', name: 'Phòng [201]', live: true },
    { id: 'r202', name: 'Phòng [202]', live: true },
    { id: 'lab', name: 'Phòng máy [Tin học]', live: false },
];

const pct = v => `${Math.min(100, Math.max(0, ((v - T_MIN) / (T_MAX - T_MIN)) * 100))}%`;

function AcRoomCard({ name, live, online, temp, motion, acOn }) {
    const isNum = live && typeof temp === 'number';
    const isErr = isNum && !(temp > T_VALID_MIN && temp < T_VALID_MAX);
    const hasTemp = isNum && !isErr;
    const pill = !live ? 'Chưa kết nối' : !online ? 'ESP32 ngoại tuyến' : acOn ? 'Đang chạy' : 'Đang tắt';
    const active = live && online && acOn;
    return (
        <View style={[s.card, { gap: 10 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={s.h2}>{name}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: active ? C.soft : '#F1F3F7', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 }}>
                    <Ionicons name="snow-outline" size={14} color={active ? C.primary : C.muted} />
                    <Text style={{ fontSize: 12, fontWeight: '700', color: active ? C.primary : C.muted }}>{pill}</Text>
                </View>
            </View>

            <View style={{ alignItems: 'center' }}>
                {isErr ? (
                    <Text style={{ fontSize: 26, fontWeight: '700', color: '#B42318', marginVertical: 4 }}>Lỗi dữ liệu</Text>
                ) : (
                    <Text style={{ fontSize: 34, fontWeight: '700', color: hasTemp ? C.primary : C.muted }}>
                        {hasTemp ? `${temp}°C` : '–'}
                    </Text>
                )}
                <Text style={s.mut}>
                    {!live ? 'Chưa có cảm biến' : isErr ? 'Cảm biến trả giá trị bất thường' : 'Nhiệt độ phòng (cảm biến)'}
                </Text>
            </View>

            <View>
                <View style={{ height: 16, justifyContent: 'center' }}>
                    <View style={{ position: 'absolute', left: pct(OFF_AT), width: `${((ON_AT - OFF_AT) / (T_MAX - T_MIN)) * 100}%`, top: 0, bottom: 0, borderRadius: 4, backgroundColor: C.warm }} />
                    <View style={{ height: 8, borderRadius: 4, backgroundColor: C.border }}>
                        <View style={{ height: 8, borderRadius: 4, backgroundColor: C.primary, width: hasTemp ? pct(temp) : '0%' }} />
                    </View>
                </View>
                <View style={{ height: 16, marginTop: 2 }}>
                    <Text style={[s.mut, { position: 'absolute', left: 0 }]}>{T_MIN}°C</Text>
                    <Text style={[s.mut, { position: 'absolute', left: pct(OFF_AT), marginLeft: -14, width: 28, textAlign: 'center' }]}>{OFF_AT}</Text>
                    <Text style={[s.mut, { position: 'absolute', left: pct(ON_AT), marginLeft: -14, width: 28, textAlign: 'center' }]}>{ON_AT}</Text>
                    <Text style={[s.mut, { position: 'absolute', right: 0 }]}>{T_MAX}°C</Text>
                </View>
            </View>

            <View style={{ backgroundColor: C.bg, borderRadius: 12, padding: 10, gap: 4 }}>
                <Text style={{ fontSize: 13, color: C.text }}>
                    <Text style={{ fontWeight: '700', color: C.primary }}>Bật</Text> khi có người và ≥ {ON_AT}°C
                </Text>
                <Text style={{ fontSize: 13, color: C.text }}>
                    <Text style={{ fontWeight: '700', color: C.muted }}>Tắt</Text> khi ≤ {OFF_AT}°C hoặc vắng người 5 phút
                </Text>
                {typeof motion === 'boolean' && (
                    <Text style={s.mut}>Hiện tại: {motion ? 'có người' : 'không có người'}</Text>
                )}
            </View>
        </View>
    );
}

// areas: từ useDevices; temp/motions/online: từ GET /guard/iot (motions: { r201, r202, lab })
export function AcSetpointPanel({ areas, temp, motions, online }) {
    return (
        <View style={{ gap: 12 }}>
            {AC_ROOMS.map(r => (
                <AcRoomCard
                    key={r.id}
                    name={r.name}
                    live={r.live}
                    online={online}
                    temp={temp}
                    motion={motions?.[r.id]}
                    acOn={!!areas?.find(a => a.id === r.id)?.dev?.ac}
                />
            ))}
        </View>
    );
}