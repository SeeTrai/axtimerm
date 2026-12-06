# ADR 002: Loading `serialport` inside the single executable

**Status:** Accepted (December 2026), with a check on a real timer still to do (below).
**Chunk:** P0.7. **Affects:** Phases 5 and 8.

## Context
`serialport` 13 is our only native module (`@serialport/bindings-cpp`, prebuilt `.node` files for every target, loaded with `node-gyp-build`). Native addons have to be loaded from a real file with `process.dlopen`, so the plan listed three options for the single executable (ADR 001): extract the addon to a real folder and `dlopen` it, ship it beside the executable, or ship a Node runtime plus app folder.

## What we tried
`serialport` 13.0.0 with `@serialport/bindings-cpp` 13.0.1, prebuilds trimmed to the target platform, inside the executable's VFS (`scripts/spike/build-sea.js`). Three ways of loading it:

| Approach | linux-x64 result |
|---|---|
| A. `import('serialport')` straight from the VFS, unchanged | **Works.** Node 26.14 loads the `.node` file from the VFS through an in-memory file (`/proc/self/maps` shows `/memfd:node-addon (deleted)`), with nothing written to disk. |
| B. `serialport` in a real `node_modules` folder beside the executable, loaded with `createRequire` | Works. |
| C. Copy the `.node` file from the VFS to a temp folder, then `process.dlopen` | Works (the addon's exports are all there). |

The Node 26.14 SEA documentation still says addons must be written to a temp file first (approach C); approach A works anyway, apparently through the newer VFS module loader. On every CI platform (spike workflow), approach A listed serial ports from inside the executable:

| Platform | `SerialPort.list()` | Native binding used for listing |
|---|---|---|
| linux-x64, linux-arm64 | listed `/dev/ttyS*` | no (Linux lists through `udevadm`; opening a port uses the binding) |
| win-x64 | listed `COM2` with its friendly name | **yes** |
| darwin-arm64 | no ports on the runner, no error | **yes** |

On linux-x64 the executable also opened a pseudo-terminal through the binding (`open` uses the native code on Linux). Reading data from a pseudo-terminal didn't arrive in the cloud container, with or without the executable, so reading was not proven there; that needs a real serial device.

## Decision
1. Ship `serialport` inside the executable's VFS and load it normally (approach A). No extraction code, no extra files.
2. Keep approach C as the documented fallback for a platform where A fails: copy the addon from the VFS to `<dataDir>/native/<version>/` and `process.dlopen` it. Approach B (a file beside the executable) is the last resort.
3. Trim prebuilds to the target platform when building (saves a few MB per executable).
4. Wrap `serialport` behind `server/src/hardware/ports.js` (Phase 5) so the loading approach lives in one file.

## Consequences
- Phase 5 can use `serialport` the normal way; nothing special for the executable.
- The release workflow must run the `ports` smoke check on every platform, so a Node or serialport upgrade that breaks approach A fails CI rather than an event.
- On Linux the user needs to be in the `dialout` group to open `/dev/ttyUSB*`; the Phase 8 service installer and `axtime doctor` should handle and explain that.

## Still to check with real hardware
With a USB-serial timer (JaCircuits or TLink) plugged into the Pi and a Windows laptop, run the spike executable:
```sh
./axtimerm-spike-linux-arm64 ports
./axtimerm-spike-linux-arm64 open /dev/ttyUSB0 9600   # trip the eyes; bytes should print
axtimerm-spike-win-x64.exe open COM3 9600
```
Bytes printing proves reading through the native binding. Record the result here; if it fails, switch to fallback C.
