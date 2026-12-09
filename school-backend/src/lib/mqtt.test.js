import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeMqttMessage,
  resolveDatabaseDeviceId,
  resolveMqttDeviceId,
} from './mqtt-protocol.js';

const base = 'smartoffice/test-project';

test('decodes sensor readings and ignores unrelated fields', () => {
  assert.deepEqual(
    decodeMqttMessage(`${base}/sensors`, Buffer.from('{"temperature":26.5,"humidity":61,"co2":500,"motion":false,"fridgeOpen":true,"extra":1}'), base),
    { kind: 'sensor', payload: { temperature: 26.5, humidity: 61, co2: 500, motion: false, fridgeOpen: true } },
  );
});

test('decodes access events without losing the granted decision', () => {
  assert.deepEqual(
    decodeMqttMessage(`${base}/rfid`, Buffer.from('{"uid":"CARD-1","granted":false}'), base),
    { kind: 'rfid', payload: { uid: 'CARD-1', granted: false } },
  );
});

test('decodes Wokwi lock and door state reports', () => {
  assert.deepEqual(
    decodeMqttMessage(`${base}/state/d10`, Buffer.from('{"locked":false}'), base),
    { kind: 'lock', payload: { locked: false } },
  );
  assert.deepEqual(
    decodeMqttMessage(`${base}/state/d9`, Buffer.from('{"doorOpen":true}'), base),
    { kind: 'door', payload: { open: true } },
  );
  assert.deepEqual(
    decodeMqttMessage(`${base}/state/12`, Buffer.from('{"on":true}'), base),
    { kind: 'device-state', topicDeviceId: '12', isOn: true },
  );
});

test('rejects invalid state and unrelated topics', () => {
  assert.throws(
    () => decodeMqttMessage(`${base}/state/12`, Buffer.from('{"on":"yes"}'), base),
    /boolean/,
  );
  assert.throws(
    () => decodeMqttMessage('other-project/rfid', Buffer.from('{"uid":"CARD-1","granted":true}'), base),
    /Topic/,
  );
});

test('maps database device IDs to Wokwi IDs and refuses unmapped devices', () => {
  const map = { 1: 'd1', 2: 'd5' };
  assert.equal(resolveMqttDeviceId(1, map), 'd1');
  assert.equal(resolveMqttDeviceId(8, map), null);
  assert.equal(resolveMqttDeviceId(8, {}), '8');
  assert.equal(resolveDatabaseDeviceId('d5', map), 2);
  assert.equal(resolveDatabaseDeviceId('d9', map), null);
});
