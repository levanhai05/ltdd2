/*
 * SMART OFFICE - Firmware ESP32 cho mo phong Wokwi (giao tiep qua MQTT)
 * Moi phong 1 PIR:
 *   - Co nguoi  -> tu bat DEN + QUAT.
 *   - May lanh  -> CHI hoat dong khi co nguoi: nhiet do > 26C thi BAT, nhiet do <= 26C thi TAT.
 *   - Vang nguoi (OCCUPANCY_HOLD_MS) -> tu tat ca DEN + QUAT + MAY LANH.
 * Den san truong bat/tat theo GIO + PHUT (chinh o khung SUA 2a). Den hanh lang theo PIR hanh lang.
 * Quet the RFID hop le -> mo cua + bat den/quat dung phong cua the.
 *
 * Cac doan duoc sua trong ban nay co khung ghi chu (tim bang Ctrl+F "SUA"):
 *   >>> SUA 1 <<<  NHIET DO / MAY LANH
 *   >>> SUA 2 <<<  DEN SAN TRUONG (chinh gio bat/tat + dong ho gia lap de demo)
 *
 * Topic (BASE = smartoffice/so-8f3k2q, phai trung voi app):
 *   BASE/cmd/<id>      app -> ESP32   {"on":true} {"brightness":80} {"speed":2} {"locked":true} {"position":60}
 *   BASE/cmd/buzzer    app -> ESP32   {"on":true,"seconds":5}
 *   BASE/setpoint/<id> app -> ESP32   (da tat: moc may lanh co dinh 26C)
 *   BASE/sensors       ESP32 -> app
 *   BASE/state/<id>    ESP32 -> app
 *   BASE/rfid          ESP32 -> app
 *   BASE/status        ESP32 -> app   (retain, LWT)
 */

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <time.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <DHT.h>
#include <ESP32Servo.h>
#include <LiquidCrystal_I2C.h>

// ====== MANG ======
const char* WIFI_SSID = "ZONE FOURT";   // Wokwi chi co mang nay; board that thi doi lai
const char* WIFI_PASS = "12345678";
const char* MQTT_HOST = "x18c8bbf.ala.asia-southeast1.emqxsl.com";
const int   MQTT_PORT = 8883;
const char* MQTT_USER = "tam104823@donga.edu.vn";
const char* MQTT_PASS = "Tam@10122004";
const String BASE = "smartoffice/so-8f3k2q";

// ====== CHAN ======
#define DHT_PIN     4
#define BUZZER_PIN  15
#define RFID_BTN    32

// ====== PHONG HOC (moi phong: 1 PIR, 1 den, 1 quat, 1 may lanh) ======
struct Room {
  const char* name;
  int pirPin;
  const char* lightId;
  const char* fanId;         // nullptr = phong khong co quat
  const char* acId;          // nullptr = phong khong co may lanh
  int acSetpoint;            // (khong con dung - moc nhiet do gio la AC_THRESHOLD)
  bool motion;
  bool hasSeenMotion;
  bool occupied;
  unsigned long lastMotionAt;
  bool autoOn;               // den + quat do che do tu dong bat
};

#define ROOM_COUNT 3
Room rooms[ROOM_COUNT] = {
  { "201", 33, "d1", "d5",    "d7",    26, false, false, false, 0, false },
  { "202", 12, "d2", "d6",    "d8",    26, false, false, false, 0, false },
  { "Tin", 27, "d3", nullptr, nullptr, 26, false, false, false, 0, false },
};

// Vang nguoi bao lau thi den + quat + may lanh tu tat
const unsigned long OCCUPANCY_HOLD_MS = 10UL * 1000UL;

// ==========================================================================
// >>> SUA 1a: NHIET DO / MAY LANH - MOC NHIET DO CO DINH <<<
// Truoc day moc nay nam trong rooms[].acSetpoint va co the bi APP doi
// (topic BASE/setpoint/<id>), vi du app gui 20C thi 24C van bat may lanh.
// Gio dung 1 hang so duy nhat, muon doi moc thi sua o day.
//   nhiet do  > AC_THRESHOLD  -> BAT may lanh
//   nhiet do <= AC_THRESHOLD  -> TAT may lanh
// ==========================================================================
const int AC_THRESHOLD = 26;
// >>> HET SUA 1a <<<

// ==========================================================================
// >>> SUA 2a: DEN SAN TRUONG - CHINH GIO O DAY <<<
// ==========================================================================
const char* YARD_ID = "d13";

// ---- GIO BAT / TAT DEN (24 gio, gio Viet Nam) ----
// Vi du thay bao "14:35 den bat": YARD_ON_HOUR = 14, YARD_ON_MIN = 35
const int YARD_ON_HOUR  = 17;    // GIO  bat den  (0..23)
const int YARD_ON_MIN   = 0;     // PHUT bat den  (0..59)
const int YARD_OFF_HOUR = 17;     // GIO  tat den  (0..23)
const int YARD_OFF_MIN  = 25;     // PHUT tat den  (0..59)
// Den sang tu luc BAT den luc TAT. Neu gio TAT nho hon gio BAT thi hieu la
// qua dem (17:00 -> 05:00 hom sau).

// ---- DONG HO GIA LAP (de demo cho thay, khong phai cho den gio that) ----
// FAKE_HOUR = -1    : dung gio that tu internet (NTP, can WiFi)
// FAKE_HOUR = 0..23 : dung dong ho gia lap, BAT DAU tu FAKE_HOUR:FAKE_MIN:FAKE_SEC
//                     luc khoi dong, roi tu chay tiep moi giay.
// Vi du demo: BAT = 14:35, dat FAKE 14:34:30 -> khoi dong xong khoang 30 giay
//             sau den tu bat.
const int FAKE_HOUR = -1;
const int FAKE_MIN  = 0;
const int FAKE_SEC  = 0;

const long GMT_OFFSET_SEC = 7 * 3600;   // GMT+7
int yardSlot = -1;
// >>> HET SUA 2a <<<

// ====== DEN HANH LANG ======
const char* HALL_ID = "d4";
#define HALL_PIR_PIN 3
const unsigned long HALL_HOLD_MS = 12UL * 1000UL;
bool hallMotion = false, hallLastMotion = false, hallAutoOn = false;
unsigned long hallLastMotionAt = 0;

// ====== THE RFID ======
struct Card { const char* uid; const char* name; bool allowed; int room; };
Card cards[] = {
  { "3A:7F:22:91", "Quan tri vien",  true,  0 },
  { "9C:12:AB:04", "Tran Thi Binh",  true,  1 },
  { "51:EE:30:7D", "Le Hoang Cuong", true,  2 },
  { "06:4B:C9:18", "Pham Minh Dung", false, -1 },
  { "DE:AD:BE:EF", "The la",         false, -1 },
};
const int CARD_COUNT = sizeof(cards) / sizeof(cards[0]);
int nextCard = 0;
const unsigned long RFID_OPEN_MS = 5000;

// ====== THIET BI ======
enum Kind { ONOFF, DIMMER, FAN, LOCK_SERVO, LOCK_LED, CURTAIN };

struct Device {
  const char* id;
  const char* name;
  Kind kind;
  int pin;
  bool on;
  int level;
};

Device devices[] = {
  { "d1",  "Den 201",        DIMMER,     16, false, 80 },
  { "d2",  "Den 202",        ONOFF,      17, false, 0  },
  { "d3",  "Den tin",        ONOFF,      18, false, 0  },
  { "d4",  "Den sanh",       ONOFF,      19, false, 0  },
  { "d5",  "Quat 201",       FAN,         2, false, 2  },
  { "d6",  "Quat 202",       FAN,         5, false, 1  },
  { "d7",  "DH 201",         ONOFF,      23, false, 0  },
  { "d8",  "DH 202",         ONOFF,      25, false, 0  },
  { "d13", "Den san truong", ONOFF,      26, false, 0  },
  { "d10", "Cua chinh",      LOCK_SERVO, 13, true,  0  },  // on = da khoa
  { "d12", "Rem hop",        CURTAIN,    14, true,  60 },
};
const int N = sizeof(devices) / sizeof(devices[0]);

WiFiClientSecure net;
PubSubClient mqtt(net);
DHT dht(DHT_PIN, DHT22);
Servo doorServo, curtainServo;
LiquidCrystal_I2C lcd(0x27, 16, 2);

// ====== PWM ======
const int PWM_FREQ = 5000;
const int PWM_BITS = 8;
const int BUZ_BITS = 10;
const int BUZ_IDLE_HZ = 3000;
ESP32PWM pwmOut[3];   // d1, d5, d6
ESP32PWM buzzer;

ESP32PWM* pwmFor(int pin) {
  for (int i = 0; i < 3; i++) {
    if (pwmOut[i].attached() && pwmOut[i].getPin() == pin) return &pwmOut[i];
  }
  return nullptr;
}

void pwmWrite(int pin, int duty) {
  ESP32PWM* p = pwmFor(pin);
  if (p) p->write(constrain(duty, 0, 255));
}

String lastMsg = "";
unsigned long lastMsgAt = 0, lastPub = 0, lastLcd = 0;
unsigned long relockAt = 0, buzzerUntil = 0, beepUntil = 0;
int beepHz = 0;
float temp = 0, hum = 0;
bool tempValid = false;     // true khi DHT da doc duoc it nhat 1 lan
int gas = 0, lux = 0, co2 = 400;
bool motion = false;
bool fridgeOpen = false;
String line1Old, line2Old;

// ---------- Dieu khien phan cung ----------
void apply(Device& d) {
  switch (d.kind) {
    case ONOFF:
      digitalWrite(d.pin, d.on ? HIGH : LOW);
      break;
    case DIMMER:
      pwmWrite(d.pin, d.on ? map(constrain(d.level, 0, 100), 0, 100, 0, 255) : 0);
      break;
    case FAN: {
      const int duty[] = { 0, 70, 160, 255 };
      pwmWrite(d.pin, d.on ? duty[constrain(d.level, 1, 3)] : 0);
      break;
    }
    case LOCK_SERVO:
      doorServo.write(d.on ? 0 : 90);
      break;
    case LOCK_LED:
      digitalWrite(d.pin, d.on ? HIGH : LOW);
      break;
    case CURTAIN:
      curtainServo.write(d.on ? map(constrain(d.level, 0, 100), 0, 100, 0, 180) : 0);
      break;
  }
}

Device* findDevice(const String& id) {
  for (int i = 0; i < N; i++) {
    if (id == devices[i].id) return &devices[i];
  }
  return nullptr;
}

void showMsg(const String& s) {
  lastMsg = s;
  lastMsgAt = millis();
  lastLcd = 0;
}

void publishState(const char* id, const char* key, bool value) {
  JsonDocument doc;
  doc[key] = value;
  char buf[48];
  serializeJson(doc, buf);
  mqtt.publish((BASE + "/state/" + id).c_str(), buf);
}

// Bat/tat 1 thiet bi theo id. Tra ve true neu trang thai thuc su thay doi.
bool autoSet(const char* id, bool on) {
  if (!id) return false;
  Device* d = findDevice(id);
  if (!d || d->on == on) return false;
  d->on = on;
  apply(*d);
  publishState(id, "on", on);
  return true;
}

// ---------- Co nguoi trong tung phong ----------
void updateOccupancy() {
  unsigned long now = millis();
  for (int i = 0; i < ROOM_COUNT; i++) {
    Room& r = rooms[i];
    if (r.motion) {
      r.lastMotionAt = now;
      r.hasSeenMotion = true;
    }
    r.occupied = r.motion || (r.hasSeenMotion && (now - r.lastMotionAt < OCCUPANCY_HOLD_MS));
  }
}

// ==========================================================================
// >>> SUA 1b: NHIET DO / MAY LANH - LOGIC BAT/TAT <<<
// Quy tac duy nhat, ap dung cho MOI phong co may lanh, moi 2 giay:
//   - Phong vang nguoi            -> TAT
//   - Co nguoi va nhiet do > 26C  -> BAT
//   - Co nguoi va nhiet do <= 26C -> TAT   (duoi 26C hoac bang 26C deu TAT)
// Khac ban cu:
//   * Ban cu dung moc acSetpoint co the bi app doi -> duoi 26C van bat.
//   * Ban cu bo qua phong vang nguoi, nen may lanh bat tay tu app luc
//     khong co ai se khong bao gio duoc tat.
//   * Ban cu khi bang dung 26C thi "giu nguyen" nen co the dang bat van bat.
// Luu y: neu bam BAT may lanh tren app luc nhiet do <= 26C thi sau toi da
// 2 giay he thong se tu TAT lai theo quy tac tren.
// ==========================================================================
void applyAc(Room& r) {
  if (!r.acId) return;                         // phong khong co may lanh (vd: Tin)

  bool wantOn;
  if (!r.occupied) {
    wantOn = false;                            // vang nguoi -> tat
  } else {
    if (!tempValid) return;                    // chua doc duoc DHT thi khong quyet dinh
    wantOn = (temp > AC_THRESHOLD);            // > 26C bat, con lai tat
  }

  if (autoSet(r.acId, wantOn)) {               // chi chay khi trang thai thuc su doi
    if (wantOn) {
      Serial.printf("[AUTO] PHONG %s: %.1fC > %dC -> BAT MAY LANH\n", r.name, temp, AC_THRESHOLD);
      showMsg(String("DH ") + r.name + ": BAT");
    } else {
      Serial.printf("[AUTO] PHONG %s: %.1fC <= %dC hoac vang nguoi -> TAT MAY LANH\n", r.name, temp, AC_THRESHOLD);
      showMsg(String("DH ") + r.name + ": TAT");
    }
  }
}

void autoAirConditioner() {
  for (int i = 0; i < ROOM_COUNT; i++) applyAc(rooms[i]);   // goi cho tat ca phong
}
// >>> HET SUA 1b <<<

// ---------- Den + quat: co nguoi thi bat, vang nguoi thi tat (kem may lanh) ----------
void roomTurnOn(Room& r) {
  autoSet(r.lightId, true);   // den phong
  autoSet(r.fanId, true);     // quat
  r.autoOn = true;
  Serial.printf("[AUTO] PHONG %s CO NGUOI -> BAT DEN + QUAT\n", r.name);
  showMsg(String("P.") + r.name + ": CO NGUOI");
  applyAc(r);                 // SUA 1: xet may lanh ngay luc vao phong theo nhiet do
}

void roomTurnOff(Room& r) {
  autoSet(r.lightId, false);
  autoSet(r.fanId, false);
  autoSet(r.acId, false);
  r.autoOn = false;
  Serial.printf("[AUTO] PHONG %s VANG NGUOI -> TAT DEN + QUAT + MAY LANH\n", r.name);
  showMsg(String("P.") + r.name + ": TAT");
}

void autoRoomDevices() {
  for (int i = 0; i < ROOM_COUNT; i++) {
    Room& r = rooms[i];
    if (r.occupied && !r.autoOn) roomTurnOn(r);
    else if (!r.occupied && r.autoOn) roomTurnOff(r);
  }
}

// ==========================================================================
// >>> SUA 2b: DEN SAN TRUONG - LOGIC THEO GIO + PHUT <<<
// Moi 2 giay kiem tra 1 lan, chi tac dong khi doi khung (sang <-> toi)
// nen van bat/tat tay duoc tu app ma khong bi ghi de lien tuc.
// ==========================================================================
void autoYardLight() {
  int h, m, s;

  if (FAKE_HOUR >= 0) {
    // Dong ho gia lap: bat dau tu FAKE_xx, chay tiep theo millis()
    unsigned long sec = (unsigned long)FAKE_HOUR * 3600UL
                      + (unsigned long)FAKE_MIN * 60UL
                      + (unsigned long)FAKE_SEC
                      + millis() / 1000UL;
    sec %= 86400UL;
    h = (int)(sec / 3600UL);
    m = (int)((sec % 3600UL) / 60UL);
    s = (int)(sec % 60UL);
  } else {
    struct tm tmNow;
    if (!getLocalTime(&tmNow, 0)) {            // chua dong bo gio
      static bool warned = false;
      if (!warned) {
        Serial.println("[AUTO] Den san truong: dang cho lay gio tu NTP...");
        warned = true;
      }
      return;
    }
    h = tmNow.tm_hour;
    m = tmNow.tm_min;
    s = tmNow.tm_sec;
  }

  // In dong ho ra Serial moi 15 giay de de theo doi khi demo
  static unsigned long lastClockLog = 0;
  if (millis() - lastClockLog > 15000UL) {
    lastClockLog = millis();
    Serial.printf("[GIO] %02d:%02d:%02d%s | den san truong bat %02d:%02d, tat %02d:%02d\n",
                  h, m, s, FAKE_HOUR >= 0 ? " (gia lap)" : "",
                  YARD_ON_HOUR, YARD_ON_MIN, YARD_OFF_HOUR, YARD_OFF_MIN);
  }

  // So sanh theo "phut trong ngay" (0..1439)
  int nowMin = h * 60 + m;
  int onMin  = YARD_ON_HOUR  * 60 + YARD_ON_MIN;
  int offMin = YARD_OFF_HOUR * 60 + YARD_OFF_MIN;

  bool night;
  if (onMin > offMin) {
    night = (nowMin >= onMin) || (nowMin < offMin);   // qua dem, vd 17:00 -> 05:00
  } else {
    night = (nowMin >= onMin) && (nowMin < offMin);   // trong cung ngay, vd 14:35 -> 14:40
  }

  int slot = night ? 1 : 0;
  if (slot == yardSlot) return;                // cung khung, khong lam gi
  yardSlot = slot;

  Device* y = findDevice(YARD_ID);
  if (!y) return;
  y->on = night;
  apply(*y);                                   // ghi ra chan GPIO26
  publishState(YARD_ID, "on", night);          // bao ve app
  Serial.printf("[AUTO] %02d:%02d -> %s DEN SAN TRUONG\n", h, m, night ? "BAT" : "TAT");
  showMsg(night ? "San truong: BAT" : "San truong: TAT");
}
// >>> HET SUA 2b <<<

// ---------- Den hanh lang ----------
void autoHallLight() {
  Device* h = findDevice(HALL_ID);
  if (!h) return;
  unsigned long now = millis();
  hallMotion = digitalRead(HALL_PIR_PIN) == HIGH;

  if (hallMotion) {
    hallLastMotionAt = now;
    if (!hallLastMotion && !h->on) {
      h->on = true;
      apply(*h);
      publishState(HALL_ID, "on", true);
      hallAutoOn = true;
      Serial.println("[AUTO] HANH LANG CO NGUOI -> BAT DEN");
      showMsg("Hanh lang: BAT");
    }
  } else if (h->on && hallAutoOn && (now - hallLastMotionAt > HALL_HOLD_MS)) {
    h->on = false;
    apply(*h);
    publishState(HALL_ID, "on", false);
    hallAutoOn = false;
    Serial.println("[AUTO] HANH LANG VANG NGUOI -> TAT DEN");
    showMsg("Hanh lang: TAT");
  }
  if (!h->on) hallAutoOn = false;
  hallLastMotion = hallMotion;
}

// ---------- MQTT ----------
void onMessage(char* topic, byte* payload, unsigned int len) {
  String t = String(topic);
  String id = t.substring(t.lastIndexOf('/') + 1);

  // ========================================================================
  // >>> SUA 1c: NHIET DO / MAY LANH - BO QUA LENH DOI MOC TU APP <<<
  // Moc nhiet do co dinh 26C (AC_THRESHOLD). Lenh BASE/setpoint/<id> tu app
  // (ke ca ban tin retain cu con luu tren broker) deu bi bo qua de khong
  // lam may lanh bat o nhiet do duoi 26C.
  // ========================================================================
  if (t.startsWith(BASE + "/setpoint/")) {
    Serial.printf("[CMD] %s: bo qua doi moc nhiet do, moc co dinh %dC\n", id.c_str(), AC_THRESHOLD);
    return;
  }
  // >>> HET SUA 1c <<<

  JsonDocument doc;
  if (deserializeJson(doc, payload, len)) return;

  if (id == "buzzer") {
    if (doc["on"] | false) {
      int sec = doc["seconds"] | 5;
      buzzerUntil = millis() + sec * 1000UL;
      Serial.printf("[CMD] buzzer -> BAO DONG %ds\n", sec);
      showMsg("!! BAO DONG !!");
    } else {
      buzzerUntil = 0;
    }
    return;
  }

  Device* d = findDevice(id);
  if (!d) return;

  if (doc["on"].is<bool>())        d->on = doc["on"];
  if (doc["locked"].is<bool>())    d->on = doc["locked"];
  if (doc["brightness"].is<int>()) d->level = doc["brightness"];
  if (doc["speed"].is<int>())      d->level = doc["speed"];
  if (doc["position"].is<int>())   d->level = doc["position"];
  apply(*d);
  if (d->kind == LOCK_SERVO) relockAt = 0;

  String state;
  if (d->kind == LOCK_SERVO || d->kind == LOCK_LED) state = d->on ? "KHOA" : "MO";
  else if (!d->on) state = "TAT";
  else if (d->kind == DIMMER || d->kind == CURTAIN) state = String(d->level) + "%";
  else if (d->kind == FAN) state = "So " + String(d->level);
  else state = "BAT";

  Serial.printf("[CMD] %s (%s) -> %s\n", d->id, d->name, state.c_str());
  showMsg(String(d->name) + ":" + state);
}

void ensureWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  Serial.println("Mat WiFi, dang ket noi lai...");
  lcd.setCursor(0, 1);
  lcd.print("WiFi: noi lai.. ");
  line2Old = "";
  WiFi.disconnect();
  WiFi.begin(WIFI_SSID, WIFI_PASS, 6);
  unsigned long t0 = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - t0 < 15000)) delay(200);
  if (WiFi.status() == WL_CONNECTED) Serial.println("WiFi OK: " + WiFi.localIP().toString());
}

void connectMqtt() {
  int fails = 0;
  while (!mqtt.connected()) {
    ensureWifi();
    lcd.setCursor(0, 1);
    lcd.print("MQTT: dang noi..");
    line2Old = "";
    String cid = "so-wokwi-" + String((uint32_t)esp_random(), HEX);
    String statusTopic = BASE + "/status";
    if (mqtt.connect(cid.c_str(), MQTT_USER, MQTT_PASS, statusTopic.c_str(), 0, true, "offline")) {
      mqtt.publish(statusTopic.c_str(), "online Wokwi-ESP32", true);
      mqtt.subscribe((BASE + "/cmd/#").c_str());
      mqtt.subscribe((BASE + "/setpoint/+").c_str());
      Serial.println("MQTT da ket noi: " + String(MQTT_HOST));
      showMsg("MQTT: OK");
    } else {
      Serial.printf("MQTT loi %d, thu lai...\n", mqtt.state());
      if (++fails >= 3) {
        WiFi.disconnect();
        fails = 0;
      }
      delay(2000);
    }
  }
}

// ---------- Coi ----------
void updateBuzzer();

void buzzerTone(int hz) {
  static int curHz = -1;
  if (hz == curHz) return;
  curHz = hz;
  if (hz <= 0) {
    buzzer.write(0);
  } else {
    buzzer.writeTone(hz);
    buzzer.write(1 << (BUZ_BITS - 1));
  }
}

void beep(int hz, int ms) {
  beepHz = hz;
  beepUntil = millis() + ms;
  updateBuzzer();
}

void updateBuzzer() {
  unsigned long now = millis();
  bool alarm = (gas > 400) || ((long)(buzzerUntil - now) > 0);
  bool beeping = (long)(beepUntil - now) > 0;
  buzzerTone(alarm ? 1000 : (beeping ? beepHz : 0));
}

// ---------- RFID ----------
void rfidWelcome(int roomIdx) {
  if (roomIdx < 0 || roomIdx >= ROOM_COUNT) return;
  Room& r = rooms[roomIdx];
  r.lastMotionAt = millis();
  r.hasSeenMotion = true;
  r.occupied = true;
  if (!r.autoOn) roomTurnOn(r);
}

void scanCard(const Card& c) {
  Device* door = findDevice("d10");
  Serial.printf("[RFID] %s (%s) -> %s\n", c.uid, c.name, c.allowed ? "MO CUA" : "GUI APP KIEM TRA");
  if (c.allowed && door) {
    door->on = false;
    apply(*door);
    relockAt = millis() + RFID_OPEN_MS;
    publishState("d10", "locked", false);
    rfidWelcome(c.room);
    beep(2000, 120);
    showMsg(String("Moi vao: ") + c.name);
  } else {
    beep(1200, 60);
    showMsg("Cho app xac nhan");
  }
  JsonDocument doc;
  doc["uid"] = c.uid;
  doc["granted"] = c.allowed;
  char buf[80];
  serializeJson(doc, buf);
  mqtt.publish((BASE + "/rfid").c_str(), buf);
}

void checkRfidButton() {
  static bool lastBtn = HIGH;
  static unsigned long lastChange = 0;
  bool b = digitalRead(RFID_BTN);
  if (b != lastBtn && (millis() - lastChange > 50)) {
    lastChange = millis();
    lastBtn = b;
    if (b == LOW) {
      scanCard(cards[nextCard]);
      nextCard = (nextCard + 1) % CARD_COUNT;
    }
  }
  if (relockAt && millis() > relockAt) {
    relockAt = 0;
    Device* door = findDevice("d10");
    if (door) {
      door->on = true;
      apply(*door);
      publishState("d10", "locked", true);
      showMsg("Cua chinh: KHOA");
    }
  }
}

// ---------- Cam bien ----------
void readSensors() {
  float t = dht.readTemperature();
  float h = dht.readHumidity();
  if (!isnan(t)) { temp = t; tempValid = true; }
  if (!isnan(h)) hum = h;

  // Da bo cam bien gas, CO2, anh sang nen dung gia tri co dinh
  gas = 0;
  co2 = 400;
  lux = 0;

  motion = false;
  for (int i = 0; i < ROOM_COUNT; i++) {
    rooms[i].motion = digitalRead(rooms[i].pirPin) == HIGH;
    if (rooms[i].motion) motion = true;
  }
}

void publishSensors() {
  JsonDocument doc;
  doc["temperature"] = round(temp * 10) / 10.0;
  doc["humidity"] = round(hum);
  doc["gas"] = gas;
  doc["light"] = lux;
  doc["co2"] = co2;
  doc["motion201"] = rooms[0].motion;
  doc["motion202"] = rooms[1].motion;
  doc["motionLab"] = rooms[2].motion;
  doc["fridgeOpen"] = fridgeOpen;
  char buf[256];
  serializeJson(doc, buf);
  mqtt.publish((BASE + "/sensors").c_str(), buf);
}

void drawLcd() {
  char l1[17];
  snprintf(l1, sizeof(l1), "%.1fC %d%% G%-4d", temp, (int)hum, gas);
  String line1 = String(l1);
  while (line1.length() < 16) line1 += ' ';

  String line2;
  if ((millis() - lastMsgAt < 4000) && lastMsg.length()) line2 = lastMsg;
  else line2 = motion ? "Co nguoi - OK" : "MQTT: OK";
  line2 = line2.substring(0, 16);
  while (line2.length() < 16) line2 += ' ';

  if (line1 != line1Old) {
    lcd.setCursor(0, 0);
    lcd.print(line1);
    line1Old = line1;
  }
  if (line2 != line2Old) {
    lcd.setCursor(0, 1);
    lcd.print(line2);
    line2Old = line2;
  }
}

// ---------- SETUP / LOOP ----------
void setup() {
  Serial.begin(115200);
  for (int i = 0; i < ROOM_COUNT; i++) pinMode(rooms[i].pirPin, INPUT_PULLDOWN);
  pinMode(RFID_BTN, INPUT_PULLUP);
  pinMode(HALL_PIR_PIN, INPUT_PULLDOWN);
  dht.begin();
  delay(2000);          // DHT22 can ~2s de on dinh
  readSensors();        // doc nhiet do + PIR truoc khi chay tu dong
  lcd.init();
  lcd.backlight();
  lcd.print("Smart Office");

  ESP32PWM::allocateTimer(0);
  ESP32PWM::allocateTimer(1);
  ESP32PWM::allocateTimer(2);
  ESP32PWM::allocateTimer(3);

  doorServo.setPeriodHertz(50);
  curtainServo.setPeriodHertz(50);
  doorServo.attach(13, 500, 2400);
  curtainServo.attach(14, 500, 2400);

  int k = 0;
  for (int i = 0; i < N; i++) {
    Device& d = devices[i];
    if (d.kind == DIMMER || d.kind == FAN) {
      if (k < 3) pwmOut[k++].attachPin(d.pin, PWM_FREQ, PWM_BITS);
    } else if (d.kind != LOCK_SERVO && d.kind != CURTAIN) {
      pinMode(d.pin, OUTPUT);
    }
  }
  buzzer.attachPin(BUZZER_PIN, BUZ_IDLE_HZ, BUZ_BITS);
  buzzer.write(0);

  for (int i = 0; i < N; i++) apply(devices[i]);

  lcd.setCursor(0, 1);
  lcd.print("WiFi...");

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS, 6);

  Serial.print("Dang ket noi WiFi");
  int tries = 0;
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
    if (++tries % 20 == 0) {
      Serial.printf("\nTrang thai WiFi: %d, thu lai...\n", WiFi.status());
      WiFi.disconnect();
      WiFi.begin(WIFI_SSID, WIFI_PASS, 6);
    }
  }
  Serial.println("\nWiFi OK: " + WiFi.localIP().toString());

  configTime(GMT_OFFSET_SEC, 0, "pool.ntp.org", "time.nist.gov");
  net.setInsecure();
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setBufferSize(512);
  mqtt.setKeepAlive(300);
  mqtt.setSocketTimeout(60);
  mqtt.setCallback(onMessage);
  connectMqtt();

  fridgeOpen = false;
  publishState("d9", "doorOpen", fridgeOpen);
  for (int i = 0; i < ROOM_COUNT; i++) {
    const char* ids[3] = { rooms[i].lightId, rooms[i].fanId, rooms[i].acId };
    for (int j = 0; j < 3; j++) {
      if (!ids[j]) continue;
      Device* d = findDevice(ids[j]);
      if (d) publishState(ids[j], "on", d->on);
    }
  }
  Device* yard = findDevice(YARD_ID);
  if (yard) publishState(YARD_ID, "on", yard->on);

  Serial.printf("Phong tu dong: SAN SANG (co nguoi -> bat den + quat; may lanh bat khi > %dC, tat khi <= %dC)\n",
                AC_THRESHOLD, AC_THRESHOLD);
  Serial.printf("Den san truong tu dong: SAN SANG (bat %02d:%02d, tat %02d:%02d)\n",
                YARD_ON_HOUR, YARD_ON_MIN, YARD_OFF_HOUR, YARD_OFF_MIN);
  Serial.printf("Den hanh lang tu dong: SAN SANG (vang nguoi %lus thi tat)\n", HALL_HOLD_MS / 1000);
}

void loop() {
  if (!mqtt.connected()) connectMqtt();
  for (int i = 0; i < 8 && mqtt.connected(); i++) mqtt.loop();

  checkRfidButton();
  updateBuzzer();
  autoHallLight();

  if (millis() - lastPub > 2000) {
    lastPub = millis();
    readSensors();
    updateOccupancy();
    autoRoomDevices();
    autoAirConditioner();
    autoYardLight();
    publishSensors();
  }
  if (millis() - lastLcd > 1000) {
    lastLcd = millis();
    drawLcd();
  }
}