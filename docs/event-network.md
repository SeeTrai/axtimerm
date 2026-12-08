# Event-day network

AXti.me needs no internet. It needs a local Wi-Fi network that the timing computer and the phones share.

## The usual setup
```
 [ laptop or Pi running AXti.me ] ── cable or Wi-Fi ── [ travel router ] ))) phones, tablets, worker laptops
```
- A **travel router** (any small Wi-Fi router) makes the network. It doesn't need an internet connection; if it has one, AXti.me ignores it.
- Plug the AXti.me computer into the router with a **cable** when you can: it frees the Wi-Fi for phones and never drops.
- Give the AXti.me computer a **fixed address** on the router (a "DHCP reservation", for example `192.168.8.20`), so the address on printed signs and PIN cards stays the same every event.
- Name the Wi-Fi something drivers recognize, and print the address or the QR code from the event page at registration and grid.

## How phones find it
- **The QR code** on each event's page (and on worker PIN cards) has the computer's network address. It works on every phone.
- **`http://axtime.local:5181`** works on iPhones, Macs, Windows laptops and many Android phones. If two AXti.me computers share one network, give one another name with `"mdnsName"` in `axtime.config.json`.
- **The number** printed when AXti.me starts (`http://192.168.x.x:5181`) always works.

## Router settings worth checking
- **Client (AP) isolation off.** Some routers, especially "guest" networks, stop devices from reaching each other; phones then can't reach AXti.me.
- **Enough clients.** 150–200 phones at a big event is a lot for a pocket router. A router rated for 100+ clients, or a second access point, helps. Results pages stay small and keep the last results when the Wi-Fi drops.
- **Channel.** At a crowded venue, pick a less busy 5 GHz channel for the phones.

## Power
A laptop on battery, or a Pi and router on a USB power bank, can run a whole day. The database saves every finish to disk as it happens, so a power cut loses nothing that was on screen.
