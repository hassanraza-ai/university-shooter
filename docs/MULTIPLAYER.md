# Multiplayer

Peer-to-peer is the default, and it works. The first browser to open the page hosts the match: tags, scores, spawns, and pickups are decided in that window. The other browsers connect to the host with WebRTC data channels. The Node process is only there to introduce them. It does not keep the score.

`?mode=server` is the fallback. In that mode the Node process is the authority again, which is the right choice when a guest cannot open a direct path to the host.

## What is unavoidable, even for peer-to-peer

Browsers cannot find each other by themselves. A static page cannot pass an offer from one computer to another. Something has to carry a few small setup messages first. After the data channels are open, the match no longer needs that something.

- **Signaling.** Each guest creates a WebRTC offer and the host answers. Those messages, and the ICE candidates that follow, have to be forwarded. This repo's Node process does that and nothing else in the default mode: one room, no match state, no database. A public "free signaling" service is a signaling server you do not operate. There is no durable free one this game should depend on, and a static file host (GitHub Pages, any web host that only serves files) cannot do it. Copying the offer by hand would avoid a server and is not workable for four people. Same-browser tricks such as `BroadcastChannel` only see other tabs on that one computer.
- **STUN.** A STUN server tells a browser what public address to advertise. It does not carry the match. The client uses two free public servers, `stun:stun.l.google.com:19302` and `stun:stun.cloudflare.com:3478`. On a normal home network, and on a LAN, the direct connection usually succeeds with those plus the machine's own addresses. STUN is not a bill.
- **TURN.** When both players are behind a strict NAT, the direct path fails and a TURN server has to relay every packet. That is bandwidth, so it is the part that costs money. There is no free TURN service worth baking in. If the peer connection fails, reload with `?mode=server` and let the Node host carry the match instead of relaying it.
- **Who is authoritative.** The host browser runs the same match rules as the server (`shared/room.js`). Guests send moves and shots. The host decides whether the move was legal and who the shot hit, then tells everyone. If the host closes the tab, the match ends. The next person to open the page becomes the host of a new match. There is no host migration.
- **Cheating and trust.** Guests cannot award themselves a point: a teleport is rejected, and the host picks the target. The host can, because the rules run in the host's browser and a modified host page can say whatever it wants. Play with people you trust, or use `?mode=server`, where nobody's browser is trusted and the Node process decides. Server mode can still be abused by someone who can modify the server. Neither mode is a competitive anti-cheat system.

## Run it locally

Node 20 or newer.

```bash
npm install
npm start
```

Open http://localhost:3000. The first window is the host. Every window after that connects to it. The status line says "You are the host" on the first one.

`?mode=server` puts the match back on Node. `PORT` changes the port (`3000` is the default). The page, the signaling socket, and (in server mode) the match all use that one port.

## Run it on a LAN

Start `npm start` on one computer. Other phones and laptops on the same Wi-Fi open `http://<that-computer's-LAN-address>:3000`. The firewall has to allow inbound TCP on that port. Players talk to the host directly after the introduction, so the match traffic does not hairpin through the Node process. You do not need a public address, and you do not need TURN on a normal LAN. You do still need the Node process running so a new player can be introduced. If it stops, people already connected keep playing; a new window cannot join until it is back.

## What hosting remains for internet play

You do not need a dedicated game server for the default mode. You need three smaller things:

1. **A place to load the page.** Any static host works for the files. This Node app also serves them.
2. **A signaling relay that stays reachable.** The smallest one is this same process: `npm start` on a small host, with WebSocket upgrade allowed on `PORT`. It forwards offers and answers and forgets them. It can sleep when nobody is joining. It should be one instance, because a second instance is a second introduction point and the two will not see each other.
3. **TURN only if direct connections fail.** Budget a relay if players are on strict office or carrier networks. Otherwise skip it and use `?mode=server` on that same Node process, which already knows how to run the match. Server mode needs the process to stay up for the whole match, not just the introduction.

Rough cost, from the providers' own pricing pages in November 2026. This is for the small Node process, either as a signaling relay or as the server-mode fallback. There is no database.

| Host | Fit for this game | Rough cost |
| --- | --- | --- |
| [Render](https://render.com/docs/free) free web service | WebSockets work. The free instance sleeps after about 15 minutes without HTTP or WebSocket traffic and takes about a minute to wake. A sleep drops new joins. Fine for signaling. Poor if you are in `?mode=server` mid-match. | $0 with 512 MB. An instance that does not sleep starts at $7 a month. |
| [Fly.io](https://fly.io/docs/about/pricing/) | WebSockets work. Leave one small machine running. Listen on the `PORT` they set. | About $2.19 a month for the smallest shared machine (256 MB) in Ashburn or Secaucus, plus about $0.02 per GB outbound in North America and Europe. The free plan is a few dollars of credit, not a permanent machine. |
| [Railway](https://docs.railway.com/pricing/free-plan) Free | WebSockets work. Sleeps after about 5–10 minutes without outbound traffic. | $0 with $1 of usage a month. |
| Railway Hobby | Stays up, which is what server mode wants. | $5 a month, including $5 of usage. A quiet Node process usually fits. |

A few dollars a month covers an always-on introducer. Add TURN on top only if you measure failed peer connections and do not want those players to fall back to server mode. STUN stays free.
