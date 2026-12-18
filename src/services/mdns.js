// Bonjour (mDNS) advertising, so the iPhone app finds the server on the home network without an
// address: it answers queries for `_vestigo._tcp.local` (and announces itself on start) with the
// port and this machine's IPv4 addresses. No dependencies: just enough of RFC 6762/6763.
//
// Multicast needs the container on the host's network (Unraid: Network Type "Host"; Docker:
// network_mode: host). In a bridge network it does nothing, and the app's subnet sweep of port 7720
// finds the server instead. Turn it off with VESTIGO_MDNS=false.
import dgram from 'node:dgram';
import os from 'node:os';
import { BRAND } from '../brand.js';

const GROUP = '224.0.0.251';
const PORT = 5353;
const SERVICE = BRAND.mdnsService;
const TTL = 120;
const T = { A: 1, PTR: 12, TXT: 16, SRV: 33, ANY: 255 };

function encodeName(name) {
  const parts = name.split('.').filter(Boolean);
  const bufs = parts.map((p) => {
    const b = Buffer.from(p, 'utf8').subarray(0, 63);
    return Buffer.concat([Buffer.from([b.length]), b]);
  });
  return Buffer.concat([...bufs, Buffer.from([0])]);
}

function record(name, type, data, { ttl = TTL, flush = true } = {}) {
  const head = Buffer.alloc(10);
  head.writeUInt16BE(type, 0);
  head.writeUInt16BE(flush ? 0x8001 : 0x0001, 2); // class IN, cache-flush for unique records
  head.writeUInt32BE(ttl, 4);
  head.writeUInt16BE(data.length, 8);
  return Buffer.concat([encodeName(name), head, data]);
}

/** Names in a query, read far enough to match ours (compression pointers followed). */
export function parseQuestions(msg) {
  const out = [];
  if (msg.length < 12) return out;
  if (msg.readUInt16BE(2) & 0x8000) return out; // a response, not a query
  const qd = msg.readUInt16BE(4);
  let off = 12;
  const readName = (start) => {
    const labels = [];
    let o = start;
    let end = -1;
    for (let hops = 0; hops < 20 && o < msg.length; hops++) {
      const len = msg[o];
      if (len === 0) { o += 1; break; }
      if ((len & 0xc0) === 0xc0) {
        if (end < 0) end = o + 2;
        o = ((len & 0x3f) << 8) | msg[o + 1];
        continue;
      }
      labels.push(msg.toString('utf8', o + 1, o + 1 + len));
      o += 1 + len;
    }
    return { name: labels.join('.').toLowerCase(), next: end >= 0 ? end : o };
  };
  for (let i = 0; i < qd && off < msg.length; i++) {
    const { name, next } = readName(off);
    if (next + 4 > msg.length) break;
    out.push({ name, type: msg.readUInt16BE(next) });
    off = next + 4;
  }
  return out;
}

function ipv4s() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  return out;
}

/** The answer packet: PTR → instance, SRV (host, port), TXT (version), A (addresses). */
export function buildResponse({ instance, host, port, version, addresses }) {
  const full = `${instance}.${SERVICE}`;
  const srv = Buffer.alloc(6);
  srv.writeUInt16BE(0, 0);
  srv.writeUInt16BE(0, 2);
  srv.writeUInt16BE(port, 4);
  const txt = Buffer.concat([`app=${BRAND.id}`, `version=${version}`, 'path=/'].map((s) => {
    const b = Buffer.from(s, 'utf8');
    return Buffer.concat([Buffer.from([b.length]), b]);
  }));
  const answers = [
    record(SERVICE, T.PTR, encodeName(full), { flush: false }),
    record(full, T.SRV, Buffer.concat([srv, encodeName(host)])),
    record(full, T.TXT, txt),
    ...addresses.map((ip) => record(host, T.A, Buffer.from(ip.split('.').map(Number)))),
  ];
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0x8400, 2); // response, authoritative
  header.writeUInt16BE(answers.length, 6);
  return Buffer.concat([header, ...answers]);
}

export function advertise({ port, version, log, name = os.hostname() }) {
  const safe = String(name || 'server').replace(/\.local$/i, '').replace(/[^A-Za-z0-9-]/g, '-').slice(0, 40) || 'server';
  const instance = `${BRAND.name} on ${safe}`;
  const host = `${BRAND.id}-${safe}.local`;
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  let closed = false;
  const send = () => {
    const addresses = ipv4s();
    if (!addresses.length || closed) return;
    const msg = buildResponse({ instance, host, port, version, addresses });
    socket.send(msg, 0, msg.length, PORT, GROUP, () => {});
  };
  socket.on('message', (msg) => {
    // (questions are read in lower case: a host named Tower is asked for as vestigo-tower.local)
    const ours = new Set([SERVICE, `${instance}.${SERVICE}`.toLowerCase(), host.toLowerCase(), '_services._dns-sd._udp.local']);
    if (parseQuestions(msg).some((q) => ours.has(q.name))) send();
  });
  socket.on('error', (err) => {
    log?.warn?.(`Bonjour advertising is off (${err.message}). The iPhone app can still find the server on port ${port}.`);
    try { socket.close(); } catch { /* already closed */ }
    closed = true;
  });
  socket.bind(PORT, () => {
    try {
      socket.addMembership(GROUP);
      socket.setMulticastTTL(255);
      socket.setMulticastLoopback(true);
    } catch (err) {
      socket.emit('error', err);
      return;
    }
    send();
    setTimeout(send, 1000).unref?.(); // RFC 6762 §8.3: announce at least twice
    log?.info?.(`Advertising "${instance}" on the local network (Bonjour)`);
  });
  socket.unref?.();
  return { close() { closed = true; try { socket.close(); } catch { /* already closed */ } } };
}
