# OpenRAG Persistence Lab v0.3.0

Independent research surface for testing whether browser-based OpenRAG nodes remain executable when hidden, backgrounded, frozen, discarded, tab-closed, or browser-closed.

## Research adapters
- Native Page Lifecycle events: visibilitychange, pagehide/pageshow, freeze/resume, document.wasDiscarded.
- Workbox 7 Background Sync Queue: retries failed witness telemetry when the browser later dispatches a Service Worker sync event. It does **not** provide persistent CPU execution.
- Native Service Worker Background Sync and Periodic Background Sync capability probes.
- Dedicated Worker pulse + bounded CPU sample.
- PeerJS 1.5.4 as an external P2P witness channel.

PageLifecycle.js from GoogleChromeLabs was evaluated as a useful cross-browser lifecycle wrapper, but its repository was archived in June 2024. This lab uses native lifecycle events so it can explicitly show which events the tested browser exposes.

## Truth boundaries
- A Service Worker can be terminated while idle and restarted for eligible events. It is not a permanently running worker.
- A frozen/discarded page cannot run JavaScript callbacks while frozen/discarded.
- Periodic Background Sync is limited and browser-controlled; it is not a fixed-frequency compute scheduler.
- Workbox Background Sync retries failed network requests; it does not keep arbitrary computation alive.
- The Vercel witness endpoint emits bounded events to runtime logs only. It does not store a durable event database.
- The WebRTC peer witness is useful while at least one side can execute JS and keep its session alive; it cannot keep a closed browser process alive.

## Automated browser validation

The Playwright workflow runs on pull requests and pushes that change this lab. It serves the checked-out branch locally and tests Chromium, Firefox, and WebKit rather than relying on a separately deployed website. The browser suite checks lifecycle capabilities, Dedicated Worker messaging, mobile viewport rendering, and that an offline mesh message is retained in IndexedDB across a page reload. The PeerJS signaling script is stubbed only for the offline persistence test; this does not validate live WebRTC connections or multi-device routing.

## Test sequence
A: foreground baseline -> B: hidden tab -> C: lock mobile screen -> D: close tab -> E: close browser process -> F: reopen and export IndexedDB records.
Repeat on desktop and mobile separately, recording browser/OS versions and power state.

## Open-source licenses
Workbox is MIT. PeerJS is MIT. PageLifecycle.js is Apache-2.0 and archived; it is not bundled in this lab.

## Multi-hop Mesh Relay Lab

Open [`mesh.html`](./mesh.html) over HTTPS on two or more devices to test a separate browser-based relay overlay.

- PeerJS provides signaling; after a peer connection opens, messages use a WebRTC data channel where the network permits a direct path.
- Peers connect manually by exchanging their Peer IDs. There is no DHT, automatic peer discovery, or guaranteed TURN relay in this experiment.
- Broadcast envelopes carry a message ID, origin, destination, timestamp, TTL, hop count, and route path. Each relay checks the route, rejects loops/duplicates, decreases the TTL, and forwards only to peers not already in the path.
- A receiving peer stores its seen marker, message record, and any next-hop outbox copy in one IndexedDB transaction before acknowledging the sender. If no peer is connected, the local outbox retains the message until the page reconnects.
- Local outbox entries expire with the envelope; the seen cache and message history are pruned to bounded retention.

### Three-node test

1. Open `mesh.html` on devices A, B, and C.
2. Connect A to B and B to C. Do not connect A directly to C.
3. Send a broadcast from A. B should log delivery and relay; C should receive it with a route showing A → B → C.
4. Disconnect C, send another message from A, then reconnect C through B. Observe the outbox behavior and message expiry.

### Limits and safety

This is an experimental message relay, not a production mesh network or distributed compute transport. The browser must remain able to execute JavaScript for a peer to relay messages; closing the browser does not leave a node running. PeerJS signaling is an external dependency. Peer IDs and route paths are not cryptographic identities, the envelope is not application-signed, and two peers can lie about delivery. Do not send private data, credentials, emergency alerts, or safety-critical messages through this lab. It is not connected to the production coordinator or worker task queue.
