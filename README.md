# Mooffast Patcher for VanMoof S3 and X3

![Mooffast Patcher](docs/screenshot.png)

- Custom motorware
- Higher speeds, up to 45 km/h
- Custom speed curves
- And more

Automatic key extraction and installation of the custom firmware: connect the bike, press **Install Mooffast Patch**, and it does the rest.

![Installing the Mooffast Patch](docs/install.gif)

## Use it in your browser

Open **[afroturk.github.io/mooffast-patcher](https://afroturk.github.io/mooffast-patcher/)** in Google Chrome or Microsoft Edge. Nothing to install: it connects to the bike over Bluetooth or a UART adapter, and your bikes, keys and settings stay in your browser. Clearing the site data of the page removes them.

Signing in with a VanMoof account goes through a small relay ([relay/worker.js](relay/worker.js)), because browsers can't call VanMoof directly. The page encrypts the connection to VanMoof itself, so the relay only passes on data it can't read.

## How to download and set up

The same patcher, running on your own computer.


Needs [Node.js](https://nodejs.org) 22.18 or newer.

On a Mac or Linux:

```bash
git clone https://github.com/afroturk/mooffast-patcher.git
cd mooffast-patcher
./mooffast
```

On Windows, in PowerShell:

```powershell
git clone https://github.com/afroturk/mooffast-patcher.git
cd mooffast-patcher
.\mooffast.cmd
```

Without git: **Code → Download ZIP**, unpack it and double-click `mooffast.cmd` (Windows).

The Mooffast Patcher opens in your browser at http://localhost:4848.

## Stock firmware

The default Mooffast Patch is included and works right away. Custom settings and going back to stock need the stock VanMoof firmware, which is not part of this repository. The Mooffast Patcher downloads it from [archive.org](https://archive.org/details/vmstockfw) into `firmware/stock/` on the first start and checks the SHA-256 of every file. Without internet, download the three `.pck` files yourself and put them there.

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md): free for personal and other noncommercial use. Selling it, or using it for paid work, is not allowed.

---

*Speeds above 25 km/h (EU) or 32 km/h (US) are not road-legal for e-bikes. The higher speeds are for private land and closed circuits only. Riding faster puts more load on the brakes, tyres and bike, and you ride at your own risk.*
