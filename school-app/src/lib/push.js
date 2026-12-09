import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { api } from './api';

// Push qua Firebase Cloud Messaging (chỉ Android).
// iOS cần thêm @react-native-firebase hoặc Expo Push Service vì getDevicePushTokenAsync trên iOS trả token APNs, không phải FCM.
// Lưu ý: Expo Go (Android) không nhận được push từ SDK 53, phải chạy bằng development build.
const SUPPORTED = Platform.OS === 'android';
const CHANNEL_ID = 'default'; // phải trùng android.notification.channelId ở backend (src/lib/push.js)

// Khi app đang mở vẫn hiện banner
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

let tokenSub = null;

const sendToken = token =>
  api('/push/token', { method: 'POST', body: { token, platform: 'android' } });

// Gọi sau khi đăng nhập. Không bao giờ ném lỗi: thiếu quyền hay lỗi mạng chỉ làm app không nhận push.
export async function registerForPush() {
  if (!SUPPORTED) return null;
  try {
    // Android 13+ chỉ hiện hộp thoại xin quyền sau khi đã có channel
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: 'Thông báo nhà trường',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
    });

    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') ({ status } = await Notifications.requestPermissionsAsync());
    if (status !== 'granted') return null;

    const { data: token } = await Notifications.getDevicePushTokenAsync();
    await sendToken(token);

    // FCM có thể đổi token: đăng ký lại với backend
    tokenSub?.remove();
    tokenSub = Notifications.addPushTokenListener(t => { sendToken(t.data).catch(() => { }); });
    return token;
  } catch (e) {
    console.warn('[push] đăng ký thất bại:', e.message);
    return null;
  }
}

// Gọi TRƯỚC khi đăng xuất (cần phiên còn hiệu lực) để máy này không nhận thông báo của tài khoản cũ.
export async function unregisterPush() {
  if (!SUPPORTED) return;
  try {
    tokenSub?.remove();
    tokenSub = null;
    const { data: token } = await Notifications.getDevicePushTokenAsync();
    await api('/push/token', { method: 'DELETE', body: { token } });
  } catch (e) {
    console.warn('[push] hủy đăng ký thất bại:', e.message);
  }
}
