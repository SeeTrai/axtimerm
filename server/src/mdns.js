// SPDX-License-Identifier: AGPL-3.0-only

// Answers "where is axtime.local?" on the local network (multicast DNS, phase-08 P8.4), so people
// can type http://axtime.local:5181 instead of an IP address. iPhones, Macs, Windows 10+ and most
// Linux machines ask this way; some Android phones don't, which is why the QR codes use the IP
// address. Uses the small pure-JS multicast-dns library; anything that goes wrong here is logged
// and leaves the server running. It also advertises a Bonjour service, `_axtime._tcp`, which the
// AXti.me iPhone and iPad app browses for, so volunteers can pick RM from a list.

import { networkInterfaces } from 'node:os';
import { addressesFacing, lanAddresses } from './lan.js';

/**
 * @typedef {object} MdnsQuestion
 * @property {string} name
 * @property {string} type
 */

/** The Bonjour service type the AXti.me app browses for (iOS plan, chunk A2). */
export const SERVICE_TYPE = '_axtime._tcp.local';
/** Asked by tools that list every service type on the network. */
const ALL_SERVICES = '_services._dns-sd._udp.local';

/**
 * What a Bonjour (DNS-SD) browser learns about us: the instance name it lists, the port, and a
 * few key=value strings so the app can tell an old RM before it connects.
 * @typedef {object} MdnsService
 * @property {string} instance One DNS label, no dots: `AXtime RM on laptop`.
 * @property {number} port
 * @property {string[]} txt For example `v=3.1.0`, `api=/api/v1`.
 */

/**
 * The service instance's own label for this computer. A DNS label can't hold dots and is at
 * most 63 bytes, so only the first part of the host name is used.
 * @param {string} hostname
 */
export function serviceInstanceName(hostname) {
  const short = hostname
    .split('.')[0]
    .replace(/[^\w -]/g, '')
    .trim();
  return `AXtime RM${short ? ` on ${short}` : ''}`.slice(0, 63);
}

/**
 * The answer to one mDNS query, or null when it isn't about us: an A record for `axtime.local`,
 * and with `service` the DNS-SD records (PTR, SRV, TXT) that let the AXti.me app find RM
 * without anyone typing an address.
 * @param {{ questions?: MdnsQuestion[] }} query
 * @param {{
 *   host: string,
 *   addresses: { address: string, netmask: string }[],
 *   remote: string,
 *   service?: MdnsService,
 * }} context `host` is the full name (`axtime.local`), `remote` the asking device's address.
 */
export function mdnsAnswer(query, { host, addresses, remote, service }) {
  if (addresses.length === 0) return null;
  const wanted = host.toLowerCase();
  const ips = addressesFacing(remote, addresses);
  const full = service ? `${service.instance}.${SERVICE_TYPE}` : '';
  /** @type {object[]} */
  const answers = [];
  /** @type {object[]} */
  const additionals = [];
  const aRecords = () =>
    ips.map((ip) => ({
      name: host,
      type: 'A',
      class: 'IN',
      ttl: 120,
      // This name is ours alone: tell caches to drop older answers for it.
      flush: true,
      data: ip,
    }));
  const srv = () =>
    service && {
      name: full,
      type: 'SRV',
      class: 'IN',
      ttl: 120,
      flush: true,
      data: { priority: 0, weight: 0, port: service.port, target: host },
    };
  const txt = () =>
    service && { name: full, type: 'TXT', class: 'IN', ttl: 4500, flush: true, data: service.txt };
  for (const q of query.questions ?? []) {
    const name = q.name.toLowerCase();
    const any = q.type === 'ANY';
    if (name === wanted && (q.type === 'A' || any)) answers.push(...aRecords());
    if (!service) continue;
    if (name === SERVICE_TYPE && (q.type === 'PTR' || any)) {
      answers.push({ name: SERVICE_TYPE, type: 'PTR', class: 'IN', ttl: 4500, data: full });
      additionals.push(srv(), txt(), ...aRecords());
    } else if (name === ALL_SERVICES && (q.type === 'PTR' || any)) {
      answers.push({ name: ALL_SERVICES, type: 'PTR', class: 'IN', ttl: 4500, data: SERVICE_TYPE });
    } else if (name === full.toLowerCase()) {
      if (q.type === 'SRV' || any) answers.push(srv());
      if (q.type === 'TXT' || any) answers.push(txt());
      if (answers.length > 0) additionals.push(...aRecords());
    }
  }
  if (answers.length === 0) return null;
  // Each record once, answers first: a query can ask for the same thing twice.
  const seen = new Set();
  const once = (/** @type {object[]} */ list) =>
    list.filter((r) => {
      const key = JSON.stringify(r);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const unique = once(answers);
  const extra = once(additionals);
  return extra.length > 0 ? { answers: unique, additionals: extra } : { answers: unique };
}

/**
 * An unsolicited announcement of our service from one address, so an app that is already
 * browsing sees RM as soon as it starts; with `goodbye`, the same records with TTL 0, which tell
 * browsers to drop RM straight away when it stops (RFC 6762 §8.3 and §10.1).
 * @param {{ host: string, ip: string, service: MdnsService, goodbye?: boolean }} options
 * @returns {{ answers: object[] }}
 */
export function serviceAnnouncement({ host, ip, service, goodbye = false }) {
  const full = `${service.instance}.${SERVICE_TYPE}`;
  /** @param {number} ttl */
  const life = (ttl) => (goodbye ? 0 : ttl);
  return {
    answers: [
      { name: SERVICE_TYPE, type: 'PTR', class: 'IN', ttl: life(4500), data: full },
      {
        name: full,
        type: 'SRV',
        class: 'IN',
        ttl: life(120),
        flush: true,
        data: { priority: 0, weight: 0, port: service.port, target: host },
      },
      { name: full, type: 'TXT', class: 'IN', ttl: life(4500), flush: true, data: service.txt },
      { name: host, type: 'A', class: 'IN', ttl: life(120), flush: true, data: ip },
    ],
  };
}

/**
 * @typedef {object} MdnsResponder
 * @property {() => boolean} active Whether at least one network is being answered on right now.
 * @property {() => void} stop
 */

/**
 * Starts answering for `<name>.local`: one responder per network address, so an answer leaves
 * through the network the asking phone is on (a single socket sends every multicast reply
 * through one interface, so a Wi-Fi phone could get its answer on Ethernet). Each responder
 * answers only the queries its own address faces; the list of addresses is checked again every
 * `rescanMs`, so joining the event Wi-Fi after starting works too.
 * @param {object} options
 * @param {string} options.name
 * @param {import('./log.js').Logger} options.log
 * @param {() => ReturnType<typeof networkInterfaces>} [options.interfaces]
 * @param {MdnsService} [options.service] Also advertise the AXti.me app's Bonjour service.
 * @param {(address: string) => Promise<import('multicast-dns').MulticastDNS>} [options.create]
 *   Opens a responder on one address; tests replace it.
 * @param {number} [options.rescanMs]
 * @returns {Promise<MdnsResponder>}
 */
export async function startMdns({
  name,
  log,
  service,
  interfaces = networkInterfaces,
  create = open,
  rescanMs = 30_000,
}) {
  const host = `${name}.local`;
  /** @type {Map<string, import('multicast-dns').MulticastDNS>} */
  const responders = new Map();
  let stopped = false;
  let warned = false;

  /**
   * Sends our service records from one responder; a socket that has already failed just skips it.
   * @param {string} ip @param {import('multicast-dns').MulticastDNS} mdns @param {boolean} goodbye
   */
  function announce(ip, mdns, goodbye) {
    if (!service) return;
    try {
      // Plain records; multicast-dns's types want dns-packet's narrower ones.
      mdns.respond(/** @type {any} */ (serviceAnnouncement({ host, ip, service, goodbye })));
    } catch (err) {
      log.debug(`Could not announce ${SERVICE_TYPE} on ${ip}`, { err });
    }
  }

  /**
   * @param {string} ip @param {import('multicast-dns').MulticastDNS} mdns
   * @param {{ goodbye?: boolean }} [options] Say goodbye first, while the socket still works.
   */
  function drop(ip, mdns, { goodbye = false } = {}) {
    if (responders.get(ip) === mdns) responders.delete(ip);
    if (goodbye) announce(ip, mdns, true);
    mdns.destroy();
  }

  async function sync() {
    const wanted = new Set(lanAddresses(interfaces()).map((a) => a.address));
    for (const [ip, mdns] of responders) if (!wanted.has(ip)) drop(ip, mdns, { goodbye: true });
    for (const ip of wanted) {
      if (responders.has(ip) || stopped) continue;
      let mdns;
      try {
        mdns = await create(ip);
      } catch (err) {
        if (!warned)
          log.warn(`Can't answer for ${host} on ${ip}; use the IP address instead`, { err });
        warned = true;
        continue;
      }
      if (stopped) {
        mdns.destroy();
        return;
      }
      responders.set(ip, mdns);
      announce(ip, mdns, false);
      mdns.on('error', (err) => {
        log.warn(`${host} stopped answering on ${ip}; use the IP address instead`, { err });
        drop(ip, mdns);
      });
      mdns.on('query', (query, rinfo) => {
        const addresses = lanAddresses(interfaces());
        const response = mdnsAnswer(query, { host, addresses, remote: rinfo.address, service });
        // Only the responder on the address facing the asker replies, out of its own network.
        if (!response || addressesFacing(rinfo.address, addresses)[0] !== ip) return;
        // A query from port 5353 gets the usual multicast answer; any other port is a plain DNS
        // client (dig, nslookup) asking directly, which expects a direct reply with its id.
        if (rinfo.port === 5353) mdns.respond(response);
        else mdns.respond({ ...response, id: query.id, questions: query.questions }, rinfo);
      });
    }
  }

  let syncing = sync();
  await syncing;
  const timer = setInterval(() => {
    syncing = syncing.then(sync, sync);
  }, rescanMs);
  timer.unref();
  if (responders.size > 0) log.info(`Answering for ${host} on the local network`);
  return {
    active: () => !stopped && responders.size > 0,
    stop: () => {
      stopped = true;
      clearInterval(timer);
      for (const [ip, mdns] of responders) drop(ip, mdns, { goodbye: true });
    },
  };
}

/**
 * Opens a responder on one address once its socket is ready. Loaded on start only, so a problem
 * with the library can't stop the server from booting.
 * @param {string} address
 * @returns {Promise<import('multicast-dns').MulticastDNS>}
 */
async function open(address) {
  const { default: multicastDns } = await import('multicast-dns');
  // Bound to every address: a socket bound to one unicast address hears no multicast on
  // Linux. `interface` picks the network it joins and sends through.
  const mdns = multicastDns({ interface: address, bind: '0.0.0.0' });
  return new Promise((resolve, reject) => {
    mdns.once('ready', () => resolve(mdns));
    mdns.once('error', (err) => {
      mdns.destroy();
      reject(err);
    });
  });
}
