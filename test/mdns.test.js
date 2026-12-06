import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildResponse, parseQuestions } from '../src/services/mdns.js';

function query(name, type = 12) {
  const labels = name.split('.').map((p) => Buffer.concat([Buffer.from([p.length]), Buffer.from(p)]));
  const q = Buffer.concat([...labels, Buffer.from([0]), Buffer.from([0, type, 0, 1])]);
  const h = Buffer.alloc(12);
  h.writeUInt16BE(1, 4);
  return Buffer.concat([h, q]);
}

test('mdns: reads the question of a Bonjour browse', () => {
  assert.deepEqual(parseQuestions(query('_vestigo._tcp.local')), [{ name: '_vestigo._tcp.local', type: 12 }]);
});

test('mdns: ignores responses and truncated packets', () => {
  const r = query('_vestigo._tcp.local');
  r.writeUInt16BE(0x8400, 2);
  assert.deepEqual(parseQuestions(r), []);
  assert.deepEqual(parseQuestions(Buffer.alloc(5)), []);
  assert.deepEqual(parseQuestions(query('_vestigo._tcp.local').subarray(0, 20)), []);
});

test('mdns: answer carries PTR, SRV with the port, TXT and one A per address', () => {
  const msg = buildResponse({ instance: 'Vestigo on tower', host: 'vestigo-tower.local', port: 7720, version: '1.2.3', addresses: ['192.168.1.5', '10.0.0.2'] });
  assert.equal(msg.readUInt16BE(2), 0x8400);
  assert.equal(msg.readUInt16BE(6), 5);
  const s = msg.toString('latin1');
  assert.ok(s.includes('Vestigo on tower'));
  assert.ok(s.includes('version=1.2.3'));
  assert.ok(msg.includes(Buffer.from([0x1e, 0x28]))); // 7720
  assert.ok(msg.includes(Buffer.from([192, 168, 1, 5])));
});
