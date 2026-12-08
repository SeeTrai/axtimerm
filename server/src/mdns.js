// SPDX-License-Identifier: GPL-3.0-only

// Answers "where is axtime.local?" on the local network (multicast DNS, phase-08 P8.4), so people
// can type http://axtime.local:5181 instead of an IP address. iPhones, Macs, Windows 10+ and most
// Linux machines ask this way; some Android phones don't, which is why the QR codes use the IP
// address. Uses the small pure-JS multicast-dns library; anything that goes wrong here is logged
// and leaves the server running.

import { networkInterfaces } from 'node:os';
import { addressesFacing, lanAddresses } from './lan.js';

/**
 * @typedef {object} MdnsQuestion
 * @property {string} name
 * @property {string} type
 */

/**
 * The answer to one mDNS query, or null when it isn't about us.
 * @param {{ questions?: MdnsQuestion[] }} query
 * @param {{ host: string, addresses: { address: string, netmask: string }[], remote: string }} context
 *   `host` is the full name (`axtime.local`), `remote` the asking device's address.
 */
export function mdnsAnswer(query, { host, addresses, remote }) {
  const wanted = host.toLowerCase();
  const asked = (query.questions ?? []).some(
    (q) => q.name.toLowerCase() === wanted && (q.type === 'A' || q.type === 'ANY'),
  );
  if (!asked || addresses.length === 0) return null;
  return {
    answers: addressesFacing(remote, addresses).map((ip) => ({
      name: host,
      type: 'A',
      class: 'IN',
      ttl: 120,
      // This name is ours alone: tell caches to drop older answers for it.
      flush: true,
      data: ip,
    })),
  };
}

/**
 * Starts answering for `<name>.local`. Returns a stop function.
 * @param {object} options
 * @param {string} options.name
 * @param {import('./log.js').Logger} options.log
 * @param {() => ReturnType<typeof networkInterfaces>} [options.interfaces]
 * @param {() => Promise<import('multicast-dns').MulticastDNS>} [options.create] For tests.
 * @returns {Promise<() => void>}
 */
export async function startMdns({ name, log, interfaces = networkInterfaces, create = open }) {
  const host = `${name}.local`;
  let mdns;
  try {
    mdns = await create();
  } catch (err) {
    log.warn(`Can't answer for ${host}; use the IP address instead`, { err });
    return () => {};
  }
  mdns.on('error', (err) => {
    log.warn(`${host} stopped answering; use the IP address instead`, { err });
  });
  mdns.on('query', (query, rinfo) => {
    const response = mdnsAnswer(query, {
      host,
      addresses: lanAddresses(interfaces()),
      remote: rinfo.address,
    });
    if (!response) return;
    // A query from port 5353 gets the usual multicast answer; any other port is a plain DNS
    // client (dig, nslookup) asking directly, which expects a direct reply with its id.
    if (rinfo.port === 5353) mdns.respond(response);
    else mdns.respond({ ...response, id: query.id, questions: query.questions }, rinfo);
  });
  log.info(`Answering for ${host} on the local network`);
  return () => mdns.destroy();
}

// Loaded on start only, so a problem with it can't stop the server from booting.
async function open() {
  const { default: multicastDns } = await import('multicast-dns');
  return multicastDns();
}
