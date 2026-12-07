(function () {
  'use strict';
  const Protocol = window.OpenRAGMeshProtocol;
  const logElement = document.getElementById('meshLog');
  const peersElement = document.getElementById('peers');
  const nodeElement = document.getElementById('nodeId');
  const queueElement = document.getElementById('queueCount');
  const statusElement = document.getElementById('meshStatus');
  const connections = new Map();
  const peerMessageCounts = new Map();
  let db;
  let nodeId = '';
  let peer;

  function log(type, detail) {
    const line = document.createElement('div');
    line.className = 'line';
    line.textContent = '[' + new Date().toLocaleTimeString() + '] ' + type + ' — ' + detail;
    logElement.prepend(line);
    while (logElement.children.length > 150) logElement.lastChild.remove();
  }
  function openDb() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('openrag-mesh-lab', 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains('outbox')) database.createObjectStore('outbox', { keyPath: 'id' });
        if (!database.objectStoreNames.contains('seen')) database.createObjectStore('seen', { keyPath: 'id' });
        if (!database.objectStoreNames.contains('messages')) database.createObjectStore('messages', { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  function requestValue(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  async function put(store, value) {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value);
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
  }
  async function remove(store, id) {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(id);
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
  }
  async function get(store, id) {
    const tx = db.transaction(store, 'readonly');
    return requestValue(tx.objectStore(store).get(id));
  }
  async function all(store) {
    const tx = db.transaction(store, 'readonly');
    return requestValue(tx.objectStore(store).getAll());
  }
  async function updateQueueCount() {
    queueElement.textContent = String((await all('outbox')).length);
  }
  async function pruneLocalStores() {
    const now = Date.now();
    const seen = await all('seen');
    for (const item of seen) if (now - item.seenAt > Protocol.MAX_AGE_MS * 2) await remove('seen', item.id);
    const outbox = await all('outbox');
    for (const item of outbox) if (!Protocol.validateEnvelope(item.envelope, now).ok) await remove('outbox', item.id);
    const messages = (await all('messages')).sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt));
    for (const item of messages.slice(500)) await remove('messages', item.id);
  }
  function updatePeers() {
    peersElement.textContent = Array.from(connections.keys()).join('\n') || 'لا توجد اتصالات مباشرة';
    statusElement.textContent = connections.size + ' اتصال مباشر';
  }
  function sendRaw(connection, data) {
    try {
      if (connection && connection.open) { connection.send(data); return true; }
    } catch (error) { log('SEND_ERROR', error.message); }
    return false;
  }
  async function sendEnvelopeToPeers(envelope, excludedPeer) {
    const destinations = Array.from(connections.entries()).filter(([id, connection]) =>
      id !== excludedPeer && !envelope.path.includes(id) && connection.open
    );
    let sent = 0;
    for (const [, connection] of destinations) {
      if (sendRaw(connection, { type: 'mesh-envelope', envelope })) sent++;
    }
    await updateQueueCount();
    return sent;
  }
  async function flushOutbox(connection) {
    const items = await all('outbox');
    let sent = 0;
    for (const item of items) {
      const check = Protocol.validateEnvelope(item.envelope);
      if (!check.ok) { await remove('outbox', item.id); continue; }
      if (item.envelope.path.includes(connection.peer)) continue;
      if (sendRaw(connection, { type: 'mesh-envelope', envelope: item.envelope })) sent++;
    }
    if (sent) log('OUTBOX_FLUSH', sent + ' queued envelopes offered to ' + connection.peer);
    await updateQueueCount();
  }
  async function persistReceived(envelope, forwarded) {
    const stores = forwarded ? ['seen', 'messages', 'outbox'] : ['seen', 'messages'];
    const tx = db.transaction(stores, 'readwrite');
    tx.objectStore('seen').put({ id: envelope.id, seenAt: Date.now(), origin: envelope.origin });
    tx.objectStore('messages').put({
      id: envelope.id, receivedAt: new Date().toISOString(), origin: envelope.origin,
      kind: envelope.kind, payload: envelope.payload, hops: envelope.hops, path: envelope.path
    });
    if (forwarded) tx.objectStore('outbox').put({ id: forwarded.id, envelope: forwarded, queuedAt: Date.now() });
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted')); });
  }
  async function receiveEnvelope(connection, envelope) {
    const check = Protocol.validateEnvelope(envelope);
    if (!check.ok) {
      log('DROP_INVALID', check.reason);
      return;
    }
    if (!Protocol.matchesPreviousHop(envelope, connection.peer)) {
      log('DROP_SPOOFED_PATH', 'last route hop does not match direct peer ' + connection.peer);
      return;
    }
    if (envelope.path.includes(nodeId)) {
      sendRaw(connection, { type: 'mesh-ack', id: envelope.id });
      log('DROP_LOOP', envelope.id);
      return;
    }
    const prior = await get('seen', envelope.id);
    if (prior) {
      sendRaw(connection, { type: 'mesh-ack', id: envelope.id });
      return;
    }
    const forwarded = Protocol.forwardEnvelope(envelope, nodeId);
    // Persist the seen marker and relay copy in one transaction before ACK.
    // If the tab crashes after ACK, the relay copy is still recoverable.
    await persistReceived(envelope, forwarded);
    sendRaw(connection, { type: 'mesh-ack', id: envelope.id });
    if (Protocol.shouldDeliver(envelope, nodeId)) {
      log('DELIVER', envelope.kind + ' from ' + envelope.origin + ': ' + String(envelope.payload.text || JSON.stringify(envelope.payload)));
    } else if (forwarded) {
      log('RELAY', envelope.id + ' toward ' + envelope.destination);
    } else {
      log('TTL_END', envelope.id + ' reached its hop limit');
    }
    if (!forwarded) return;
    await sendEnvelopeToPeers(forwarded, connection.peer);
    await updateQueueCount();
  }
  function attachConnection(connection) {
    if (!connection || connections.has(connection.peer)) return;
    connections.set(connection.peer, connection);
    connection.on('open', async () => {
      log('PEER_CONNECTED', connection.peer);
      updatePeers();
      await flushOutbox(connection);
    });
    connection.on('data', async data => {
      if (!data || typeof data !== 'object') return;
      if (data.type === 'mesh-ack' && typeof data.id === 'string') {
        await remove('outbox', data.id);
        await updateQueueCount();
        return;
      }
      if (data.type !== 'mesh-envelope') return;
      const now = Date.now();
      const recent = (peerMessageCounts.get(connection.peer) || []).filter(ts => now - ts < 60_000);
      if (recent.length >= 120) { log('RATE_LIMIT', connection.peer); return; }
      recent.push(now);
      peerMessageCounts.set(connection.peer, recent);
      await receiveEnvelope(connection, data.envelope);
    });
    connection.on('close', () => {
      connections.delete(connection.peer);
      peerMessageCounts.delete(connection.peer);
      log('PEER_DISCONNECTED', connection.peer);
      updatePeers();
    });
    connection.on('error', error => log('PEER_ERROR', error.message));
    if (connection.open) {
      updatePeers();
      flushOutbox(connection).catch(error => log('OUTBOX_ERROR', error.message));
    }
  }
  async function publish(text) {
    const envelope = Protocol.createEnvelope({ origin: nodeId, kind: 'text', payload: { text } });
    await put('seen', { id: envelope.id, seenAt: Date.now(), origin: nodeId });
    await put('messages', { id: envelope.id, receivedAt: new Date().toISOString(), origin: nodeId, kind: 'text', payload: { text }, hops: 0, path: [nodeId] });
    await put('outbox', { id: envelope.id, envelope, queuedAt: Date.now() });
    log('ORIGIN', text);
    const sent = await sendEnvelopeToPeers(envelope, null);
    if (!sent) log('QUEUED_OFFLINE', 'Stored locally until a peer connects');
    await updateQueueCount();
  }
  function setStatus(text, bad) {
    statusElement.textContent = text;
    statusElement.dataset.state = bad ? 'bad' : 'ok';
  }

  async function boot() {
    if (!window.Peer) throw new Error('PeerJS library did not load');
    db = await openDb();
    await pruneLocalStores();
    const stored = localStorage.getItem('openrag-mesh-node-id');
    nodeId = stored || crypto.randomUUID();
    localStorage.setItem('openrag-mesh-node-id', nodeId);
    nodeElement.textContent = nodeId;
    peer = new Peer(nodeId, { debug: 1 });
    peer.on('open', id => {
      nodeId = id;
      nodeElement.textContent = id;
      setStatus('متصل بخادم الإشارة · ' + connections.size + ' peers', false);
      log('NODE_READY', id);
    });
    peer.on('connection', attachConnection);
    peer.on('disconnected', () => setStatus('انقطع خادم الإشارة؛ الاتصالات الحالية قد تستمر', true));
    peer.on('close', () => setStatus('تم إغلاق PeerJS', true));
    peer.on('error', error => { setStatus(error.type + ': ' + error.message, true); log('PEERJS_ERROR', error.message); });
    await updateQueueCount();
    const messages = await all('messages');
    log('LOCAL_HISTORY', messages.length + ' persisted messages');
  }

  document.getElementById('connectBtn').addEventListener('click', () => {
    const remoteId = document.getElementById('remoteId').value.trim();
    if (!Protocol.validNodeId(remoteId) || remoteId === nodeId) return log('CONNECT_REJECTED', 'Enter a valid different peer ID');
    if (connections.has(remoteId)) return log('CONNECT_INFO', 'Already connected to ' + remoteId);
    attachConnection(peer.connect(remoteId, { reliable: true, serialization: 'json' }));
    log('CONNECTING', remoteId);
  });
  document.getElementById('sendBtn').addEventListener('click', async () => {
    const input = document.getElementById('message');
    const text = input.value.trim();
    if (!text) return;
    try { await publish(text.slice(0, 1000)); input.value = ''; }
    catch (error) { log('PUBLISH_ERROR', error.message); }
  });
  document.getElementById('refreshBtn').addEventListener('click', async () => {
    await updateQueueCount();
    const messages = await all('messages');
    log('LOCAL_HISTORY', messages.length + ' persisted messages');
  });
  document.getElementById('clearQueueBtn').addEventListener('click', async () => {
    const items = await all('outbox');
    for (const item of items) await remove('outbox', item.id);
    await updateQueueCount();
    log('OUTBOX_CLEARED', items.length + ' envelopes removed locally');
  });
  window.addEventListener('beforeunload', () => { if (peer) peer.destroy(); });
  boot().catch(error => { setStatus(error.message, true); log('BOOT_ERROR', error.message); });
})();
