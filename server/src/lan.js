// SPDX-License-Identifier: AGPL-3.0-only

// The addresses phones use to reach this computer (phase-08 P8.4). A laptop often has several:
// the event Wi-Fi, a cable, plus virtual adapters from Docker, VPNs or virtual machines that a
// phone can never reach. The best guess goes first, because QR codes and PIN cards use it.

import { networkInterfaces } from 'node:os';

/** @typedef {ReturnType<typeof networkInterfaces>} Interfaces */

// Adapter names that belong to containers, VPNs and virtual machines, not to a real network.
const VIRTUAL =
  /^(docker|br-|veth|virbr|vmnet|vboxnet|vEthernet|VirtualBox|VMware|utun|tun|tap|wg|tailscale|zt|ham|llw|awdl|anpi|bridge)/i;

/**
 * How likely a phone can reach this address: lower is better.
 * @param {string} name Adapter name.
 * @param {string} address IPv4 address.
 */
function rank(name, address) {
  const [a, b] = address.split('.').map(Number);
  let score;
  if (a === 192 && b === 168) score = 0;
  else if (a === 10) score = 1;
  else if (a === 172 && b >= 16 && b <= 31) score = 2;
  else if (a === 169 && b === 254)
    score = 9; // no DHCP answer: only useful as a last resort
  else score = 3;
  return VIRTUAL.test(name) ? score + 10 : score;
}

/**
 * This computer's IPv4 network addresses, best first for phones.
 * @param {Interfaces} [interfaces]
 * @returns {{ name: string, address: string, netmask: string }[]}
 */
export function lanAddresses(interfaces = networkInterfaces()) {
  /** @type {{ name: string, address: string, netmask: string, score: number, order: number }[]} */
  const found = [];
  for (const [name, list] of Object.entries(interfaces)) {
    for (const item of list ?? []) {
      if (item.family !== 'IPv4' || item.internal) continue;
      found.push({ ...item, name, score: rank(name, item.address), order: found.length });
    }
  }
  return found
    .sort((x, y) => x.score - y.score || x.order - y.order)
    .map(({ name, address, netmask }) => ({ name, address, netmask }));
}

/**
 * URLs people can type on a phone or laptop to reach the server: localhost first (this computer),
 * then the network addresses, best first.
 * @param {string} host The bind address.
 * @param {number} port
 * @param {Interfaces} [interfaces]
 * @returns {string[]}
 */
export function lanUrls(host, port, interfaces = networkInterfaces()) {
  if (host !== '0.0.0.0' && host !== '::') {
    // IPv6 literals need brackets in a URL: http://[::1]:3000
    return [`http://${host.includes(':') ? `[${host}]` : host}:${port}`];
  }
  return [
    `http://localhost:${port}`,
    ...lanAddresses(interfaces).map((a) => `http://${a.address}:${port}`),
  ];
}

/** URLs that only work on this computer, never on a phone. */
export const LOCAL_URL = /\/\/(localhost|127\.|\[::1\])/;

/** @param {string} ip */
function toInt(ip) {
  return ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);
}

/**
 * The addresses on the same network as `remote` (the phone that asked), or all of them when none
 * is: so an mDNS answer names the address the phone can actually reach.
 * @param {string} remote
 * @param {{ address: string, netmask: string }[]} addresses
 * @returns {string[]}
 */
export function addressesFacing(remote, addresses) {
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(remote)) return addresses.map((a) => a.address);
  const same = addresses.filter((a) => {
    const mask = toInt(a.netmask);
    return (toInt(a.address) & mask) === (toInt(remote) & mask);
  });
  return (same.length > 0 ? same : addresses).map((a) => a.address);
}
