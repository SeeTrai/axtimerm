# Timing hardware

AXti.me reads timers over a serial port (a USB-to-serial cable on modern computers). Without a timer, the **Manual Timer** screen times runs from a phone.

| Interface | Use it for |
|---|---|
| **JaCircuits Normal** | Timers that send only finished times; each goes to the next car in the queue. |
| **JaCircuits Chrono** | Start, finish, up to two splits and the timer's own reset buttons; AXti.me tracks every car on course. |
| **TLink Direct** | Race America TLink sensors: start and finish, battery levels and errors. |

## Connect
1. Plug in the timer's USB-serial cable before starting AXti.me (it also finds cables plugged in later).
2. Make the event **live** (the event's page → **Go live**). Times only go to the live event.
3. Open **Timing hardware** (club admin menu, or the Time Keeper's timer badge), choose the **interface** and the **port**, and switch **Use timing hardware** on.
4. The page shows the connection in plain words and the last 50 things the timer sent. Unplugged cables reconnect by themselves.

Ports look like `COM3` on Windows, `/dev/cu.usbserial-…` on a Mac and `/dev/ttyUSB0` on a Pi. `axtime doctor` lists them.

## Raspberry Pi and Linux: permission
The user running AXti.me must be in the `dialout` group to open serial ports. `install-service` does this for its `axtime` user. When you run it yourself:
```bash
sudo usermod -aG dialout $USER
```
then log out and back in.

## When it goes wrong
- **Permission denied:** the `dialout` group above, or another program (an old RM, a terminal) has the port open.
- **Nothing arrives:** check the interface matches the timer, then the cable. Most timers use 9600 baud, which AXti.me sets.
- **"The timer is sending data that can't be read"** (and "unreadable data" on the Time Keeper's timer badge): bytes arrive but none make sense. The interface chosen doesn't match the timer, the timer is set to a speed other than 9600 baud, or the cable is bad. Garbled data never becomes a time.
- **A low TLink battery** shows on the Time Keeper's timer badge (the weakest sensor, at 3 bars or fewer) as well as on the Hardware page.
- **A car drove off course:** press **Left course** on that car in the Time Keeper. It gets a DNF and the timer drops its start.
- **A false finish** (a stray beam gave the wrong car a time): press **Reset finish** in the Time Keeper. The car goes back on course with its time cleared, and the timer puts its start back, so its real finish is timed from its own start.
- **Keep recordings of what the timer sends** (on the Hardware page, on by default). The files in `captures/` in the data folder help when reporting a problem.
