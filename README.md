# Packages

One web page on which every package stands with its state, any number at once, whichever company carries it.

![The page with example tracking numbers](docs/page.png)

Press "Refresh all" and the companies are asked, all at once, or "Refresh" on a line for that package alone. By itself the page does the same every day at 10:00, and asks for a package on its day of delivery. Paste one number, a hundred of them, links from companies or shops, Amazon "Share tracking" links or a whole shipping email. Each package gets one line: state, name, companies, day of delivery, whether someone has to sign for it, the last scan and when it was last refreshed. Delivered packages stand first, then what needs you: pick-up, import charges, a missing postcode. A tap on a line opens the history, the company's page and a field for your own name.

## Run it

Node.js 26.15 or newer, or 24.24 or newer of 24 (older ones can take all memory, [nodejs/node#67363](https://github.com/nodejs/node/issues/67363)):

```sh
npm install
npm start
```

The page is then at http://localhost:8410. `PORT` and `HOST` change the address; the page has no password, so `HOST` should name a private network only. `LIST=FOLDER` keeps one list for all of one's devices, as below.

On a Mac, `./mac.sh` in place of `npm start` keeps the page there: after each login, at the same address, with no window. The server takes about 60 MB and reads the engine (250 MB more) when the page is opened; ten minutes after the last question it ends and launchd starts it again without. Past 2000 MB (`MOST_MB`) it ends itself at once; 194 packages asked together take about 1000. Once a day it takes what is new on GitHub's `main`, such as the newer engine of the monthly job. `./mac.sh off` takes it away; what goes wrong stands in `~/Library/Logs/parcels.log`. A change of the page or the script is there at the next load, one of the server after `./mac.sh` or ten minutes of rest.

## On an iPhone

With `mac.sh`, or `LIST=FOLDER npm start`, the list stands in that folder (`~/.local/state/packages-list` on a Mac) and is the same on every device. Press "To another device" on the computer, point the iPhone's camera at the code and tap the link. The page opens with the same packages; what is added, named or removed on one device is so on the other at once.

- The iPhone has to be on the same network as the computer, and the computer awake. The link names the computer, not its address, so it stays the same on another network.
- "Refresh" on the iPhone is done by the page that is open on the computer, whose script reads the shops. When none is open there, the server asks the companies, and the orders at shops stay as they were.
- The link holds a key of 128 random bits. Another device on the network gets nothing without it; whoever has the link and is on that network can see and change the list. The link is plain `http`: somebody who can listen in on the network can read what passes. A new key makes the old link worthless: delete `key` in the folder and run `./mac.sh`.
- The key of Ship24 is not given to other devices. The places of a driver on the road are passed on and written nowhere.

`npm test` checks the reading of numbers, without the network. `npm run test:page` goes through the page in Chrome, WebKit and Firefox (`--at ADDRESS` takes one that is online; `npx playwright-core install chromium-headless-shell webkit firefox`) and asks real companies about the made-up numbers in `test/numbers.json`. `node test/alive.mjs` counts how many of some 30 companies answer; a monthly job takes a newer engine only if about as many do as before.

## How it works

- `index.html` is the whole page: no framework, no request to any other place. The list is kept in the browser, and with `LIST` by the server, too.
- `shared.mjs` is that list on the server: one file, and a stream to each open page that carries every change.
- `track.mjs` reads the numbers and asks the companies through [universal-parcel-scraper](https://github.com/plhery/universal-parcel-scraper), without a key or an account. `build.mjs` bundles it so that it starts fast.
- Until 29 December 2026 the page stood at Netlify (`netlify.toml`, `netlify/server/index.mjs`). Nothing is published there any more.
- `ship24.mjs` asks Ship24's official interface, with a key, for the companies that turn programs away, when nobody else had the parcel.
- `api/find.mjs` and `api/track.mjs` are the two handlers, `server.mjs` serves them on one's own computer.
- The company is asked first. When it gives nothing, Ship24, Ordertracker, Track718 and UPU are asked. All of them receive the number, and a postcode if you gave one.
- "To another device" without `LIST`, hidden at `localhost`, which no other device reaches then, makes a link that holds the list after its `#`, which browsers do not send to a server. Whoever has the link can read the numbers, names, postcodes and the key in it.

## Signature

"true" in red where a company or shop asks for one, "false" everywhere else. The engine has no field for it, so `signs()` reads the raw answers: a field set for it (FedEx `signatureRequired`, YunExpress `IsSignature`, Swiss Post `mailpieceSignatureRequired`), a service of that kind (Royal Mail Signed For, Special Delivery, Tracked with Signature) or a sentence (DHL eCommerce UK "will require the parcel to be signed for", La Poste "sera livré avec signature"). "Signed for by", said after the delivery, does not count. The same lines stand in `track.mjs` and `shops.user.js`.

## What holds here

- who gets in from another device: every address without the link's key answers 404, a strange host name 403; measured by `node --test test/list.test.mjs`; 2027-01-01: 16 of 16 refused, met
- one list: each package, state and change is the same on computer and iPhone; measured by `node --test test/devices.test.mjs`; 2027-01-01: 13 of 13, met
- who is asked: nobody but by a press, a new package, the day of delivery and ten o'clock; measured by `node --test test/live.test.mjs`; 2027-01-01: 19 of 19, met
- what a line says, for each company and shop, at 1280 and 390 pixels; measured by `node --test test/find.test.mjs test/field.test.mjs test/shops.test.mjs`; 2027-01-02: 79 of 79 in two runs, 8 of them failed in the first on a full Mac, met
- what stays private: no number in an address or the log, the list's file is its owner's alone, no driver's place in a store; measured by the tests of the list, the devices and the driver; 2027-01-01: met
- memory: the server ends itself past 2000 MB; 194 packages at once take about 1000, measured on 29 December 2026; met
- the companies still answer: about as many of some 30 as before a newer engine; measured by `node test/alive.mjs` in the monthly job; met when that job is green

## Limits

- Companies change their sites and turn programs away. The line then says so, keeps the last state with its age and links to the company's page.
- Some companies answer only a browser with a person in front of it: Royal Mail, USPS, SF Express, Mondial Relay, Speedy. Their line opens the company's page with the number. All but Speedy show here too with a free key of [Ship24](https://www.ship24.com/tracking-api) (10 new packages a month): paste the key into the field at the top. It stays in the browser and goes only to this page's server and to Ship24.
- A package from Amazon itself is shown only in the account; the order's "Share tracking" link works in its place. A number of a package that Amazon carries for another shop works.
- A press asks, the clock at 10:00, and the day of delivery. Every day at 10:00, by the clock of the computer it is open on, the page does what a press of "Refresh all" does: in a background tab too, once for all tabs, after a sleep of the computer once when it is awake. A "Refresh all" that runs just then, or was pressed since, is that day's. A page opened after 10:00 waits for the next day.
- On the day that its company set, or that it went out for delivery, a package is refreshed by itself every 60 to 120 minutes, within its hours every 15 to 30, each wait a new random one, until it is delivered: that package and its companies alone, also in a background tab, once for all tabs. The page has to be open; after a sleep of the computer what is due is asked once. An estimate is no such day.
- At any other time a press asks, and a newly added package is asked at once, for that package alone. "Refresh all": every package that is not delivered, the shops for new orders, the driver of one out for delivery. "Refresh" on a line, a delivered one too: the shop, the companies and the driver of that package, nobody else; only a number of Amazon's own carrier is looked for in the list of Amazon orders. Loading the page, coming back to it, and saving a postcode ask nobody; the lines show what was last known, and the time of the last "Refresh all" stands beside the count. A question lost on its way waits for the next press; a script that no longer answers is given up after 100 seconds.
- Presses of their own kind fetch what they name: a link to a company's page opens it, an opened line with a driver on the road loads its map, "To another device" asks Amazon for the links it hands over. A pasted text goes to this page's server, which reads the numbers in it; what is new in the list is asked at once.
- An open tab asks this page's own server once a minute for the page's version and takes a newer one by itself, not while somebody is asked or types or a driver is on the map; the text in the field, the opened lines and the place on the page stay. The server's log says which page a tab holds.
- The tab's name counts the delivered packages on the page, "2 NEW DELIVERIES", until "Remove" in their lines.
- A state older than 30 days no longer counts as something that needs you.

## Licence

The project's own code is released into the public domain under the [Unlicense](LICENSE). The engine keeps its own licence below.

## Licence of the engine

universal-parcel-scraper is under the [PolyForm Noncommercial License 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0): noncommercial use only.

Required Notice: Copyright (c) 2026 Paul-Louis Hery (https://github.com/plhery/universal-parcel-scraper)

## Orders at Amazon, AliExpress, eBay and Brother UK

Only the signed-in buyer's browser can open these. `shops.user.js`, a user script for Violentmonkey, reads them there and gives the page the state only; order numbers and links go to no server.

A Brother UK order's link, `https://store.brother.co.uk/account-management/my-order?id=Entity-Order-…`, stands as ordered until its order page shows a tracking link; then its number is followed like any other parcel. The page is read with each "Refresh all", also the one at 10:00. The lists of orders are read with each "Refresh all", AliExpress's and eBay's once a package of theirs is on the page. `npm test` reads hand-written pages in `test/shops/`; `test/shops-firefox.mjs` installs the script in a real, separate Firefox.

## Companies that answer only on their own page

FedEx, Royal Mail, Parcelforce, YunExpress, Speedy, InPost UK (Yodel's numbers), DHL, and parcelsapp.com for USPS and SF Express: the same script opens the company's page in a background tab, one at a time, reads the answer that page gets, or else the history it shows, and closes the tab. That happens too when a general tracker passed on some of the company's scans: the page has its own words and the day. A page that turns the background tab away is read when it is opened by the line's button. YunExpress names the number that the last company has for the package: that company is asked with it, and what it says stands in the same line. DHL's answer goes on to `api/read.mjs`, without the recipient and the address, where the engine reads it as if it had asked itself. What each gave stands in the server's log, without the number. For an Amazon scan the log also names the clock it was written in: the script takes the first of the page's, the shop's and China's that puts no scan into the future. Mondial Relay answers the script without a tab when the pasted link holds the shop's brand (`codeMarque`). A line for which nobody names a day takes parcelsapp's estimate, once a day. A package is read this way when the server's answer is not enough, once with each "Refresh all". DPD UK answers the script without a tab, too: the day, the depot and the hour stand in its answer only for a browser signed in on DPD's own page, by the postcode or by the link in its email, for a day. `READ=fedex:NUMBER,speedy:NUMBER node test/shops-firefox.mjs …` reads the real pages in a headless Firefox.

## The driver on the day of delivery

While a package is out for delivery, its line shows the stops before the user's, the hours and a map with the driver, as of the last refresh, with its time. `shops.user.js` asks Amazon and DPD UK, once with each refresh, with the browser's own sign-in there; the server (`live.mjs`) asks ArrowXL and bpost. Places stay in the open page: in no store, link or log. The map is up to six tiles of OpenStreetMap, which so learns the area, not the places; without a driver on the road no tile is asked for.
