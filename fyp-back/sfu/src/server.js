import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import mediasoup from 'mediasoup'
import { WebSocketServer } from 'ws'

const port = Number(process.env.SFU_PORT || 8001)
const jwtSecret = process.env.DEVNEXUS_JWT_SECRET_KEY
const listenIp = process.env.MEDIASOUP_LISTEN_IP || '127.0.0.1'
const announcedAddress = process.env.MEDIASOUP_ANNOUNCED_ADDRESS || undefined
const minPort = Number(process.env.MEDIASOUP_MIN_PORT || 40000)
const maxPort = Number(process.env.MEDIASOUP_MAX_PORT || 49999)
const allowedOrigins = new Set(
  (process.env.SFU_ALLOWED_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
)

if (!jwtSecret) {
  throw new Error('DEVNEXUS_JWT_SECRET_KEY must be configured for SFU authentication.')
}
if (process.env.DEVNEXUS_JWT_ALGORITHM && process.env.DEVNEXUS_JWT_ALGORITHM !== 'HS256') {
  throw new Error('The SFU currently supports only HS256 access tokens.')
}

const httpServer = createServer((request, response) => {
  if (request.url === '/health') {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ status: 'ok', service: 'triflow-sfu' }))
    return
  }

  response.writeHead(404)
  response.end()
})

const webSocketServer = new WebSocketServer({
  server: httpServer,
  maxPayload: 64 * 1024,
})

const rooms = new Map()
const roomCreations = new Map()
const endedRooms = new Set()
let mediaWorker
try {
  mediaWorker = await mediasoup.createWorker({
    rtcMinPort: minPort,
    rtcMaxPort: maxPort,
  })
} catch (error) {
  if (process.platform === 'win32' && error instanceof Error && error.message.includes('spawn UNKNOWN')) {
    throw new Error(
      'Windows could not launch mediasoup-worker.exe (spawn UNKNOWN). Check Windows Application Control ' +
      'or Smart App Control logs; your current policy may be blocking the native worker. Ask your ' +
      'administrator to approve a trusted build, or run the SFU in an approved Linux/container environment. ' +
      'Do not disable or bypass your device security policy.',
      { cause: error },
    )
  }
  throw error
}

mediaWorker.on('died', (error) => {
  console.error('mediasoup worker died', error)
  process.exit(1)
})

function verifyAccessToken(token) {
  const [encodedHeader, encodedPayload, encodedSignature] = token.split('.')
  if (!encodedHeader || !encodedPayload || !encodedSignature) {
    throw new Error('Invalid access token.')
  }

  const header = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString('utf8'))
  if (header.alg !== 'HS256') throw new Error('Unsupported access-token algorithm.')

  const expectedSignature = createHmac('sha256', jwtSecret)
    .update(`${encodedHeader}.${encodedPayload}`)
    .digest()
  const actualSignature = Buffer.from(encodedSignature, 'base64url')
  if (
    actualSignature.length !== expectedSignature.length ||
    !timingSafeEqual(actualSignature, expectedSignature)
  ) {
    throw new Error('Invalid access token signature.')
  }

  const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'))
  if (
    typeof payload.sub !== 'string' ||
    !payload.sub ||
    typeof payload.exp !== 'number' ||
    !Number.isFinite(payload.exp) ||
    payload.exp <= Date.now() / 1000
  ) {
    throw new Error('Missing or expired access token.')
  }

  return payload
}

async function getOrCreateRoom(roomId) {
  if (endedRooms.has(roomId)) throw new Error('This meeting has ended.')
  let room = rooms.get(roomId)
  if (room) return room

  let roomPromise = roomCreations.get(roomId)
  if (!roomPromise) {
    roomPromise = mediaWorker.createRouter({
      mediaCodecs: [
        {
          kind: 'audio',
          mimeType: 'audio/opus',
          clockRate: 48000,
          channels: 2,
        },
        {
          kind: 'video',
          mimeType: 'video/VP8',
          clockRate: 90000,
          parameters: {},
        },
      ],
    }).then((router) => {
      const newRoom = {
        id: roomId,
        router,
        peers: new Map(),
        hostPeerId: null,
        startedAt: Date.now(),
      }
      rooms.set(roomId, newRoom)
      return newRoom
    })
    roomCreations.set(roomId, roomPromise)
  }

  try {
    return await roomPromise
  } finally {
    if (roomCreations.get(roomId) === roomPromise) roomCreations.delete(roomId)
  }
}

function send(socket, message) {
  if (socket.readyState === 1) socket.send(JSON.stringify(message))
}

function notifyRoom(room, event, data, exceptPeerId = null) {
  for (const peer of room.peers.values()) {
    if (peer.id !== exceptPeerId) send(peer.socket, { type: 'notification', event, data })
  }
}

function getRecordingState(room, peerId) {
  const participants = [...room.peers.values()].map((peer) => ({
    peerId: peer.id,
    displayName: peer.displayName,
    consented: peer.recordingConsent,
  }))
  const isRecording = participants.length > 0 && participants.every((participant) => participant.consented)

  return {
    status: isRecording ? 'recording' : 'awaiting-consent',
    hostPeerId: room.hostPeerId,
    isHost: peerId === room.hostPeerId,
    meetingStartedAt: room.startedAt,
    serverNow: Date.now(),
    participants,
  }
}

function notifyRecordingState(room) {
  for (const peer of room.peers.values()) {
    send(peer.socket, {
      type: 'notification',
      event: 'recording-state',
      data: getRecordingState(room, peer.id),
    })
  }
}

function closePeer(peer) {
  for (const consumer of peer.consumers.values()) consumer.close()
  for (const producer of peer.producers.values()) producer.close()
  for (const transport of peer.transports.values()) transport.close()
  peer.consumers.clear()
  peer.producers.clear()
  peer.transports.clear()
}

async function joinRoom(peer, { roomId, displayName }) {
  if (peer.room) throw new Error('This connection has already joined a room.')
  if (
    typeof roomId !== 'string' ||
    roomId.length < 1 ||
    roomId.length > 128 ||
    !/^[a-zA-Z0-9_-]+$/.test(roomId)
  ) {
    throw new Error('Invalid meeting room ID.')
  }

  const room = await getOrCreateRoom(roomId)
  const safeDisplayName =
    typeof displayName === 'string' ? displayName.trim().slice(0, 80) : ''
  if (!room.hostPeerId) room.hostPeerId = peer.id
  peer.room = room
  peer.displayName = safeDisplayName || `Guest ${peer.id.slice(0, 6)}`
  peer.recordingConsent = false
  room.peers.set(peer.id, peer)

  const existingPeers = [...room.peers.values()].filter((item) => item.id !== peer.id)
  const existingProducers = existingPeers.flatMap((item) =>
    [...item.producers.values()].map((producer) => ({
      producerId: producer.id,
      peerId: item.id,
      displayName: item.displayName,
      kind: producer.kind,
    })),
  )

  notifyRoom(
    room,
    'peer-joined',
    { peerId: peer.id, userId: peer.userId, displayName: peer.displayName },
    peer.id,
  )
  notifyRecordingState(room)

  return {
    peerId: peer.id,
    userId: peer.userId,
    displayName: peer.displayName,
    routerRtpCapabilities: room.router.rtpCapabilities,
    peers: existingPeers.map(({ id, userId, displayName: name }) => ({
      peerId: id,
      userId,
      displayName: name,
    })),
    producers: existingProducers,
    recording: getRecordingState(room, peer.id),
  }
}

async function createWebRtcTransport(peer, { direction }) {
  if (!peer.room) throw new Error('Join a room before creating a transport.')
  if (direction !== 'send' && direction !== 'recv') throw new Error('Invalid transport direction.')

  const transport = await peer.room.router.createWebRtcTransport({
    listenInfos: ['udp', 'tcp'].map((protocol) => ({
      protocol,
      ip: listenIp,
      ...(announcedAddress ? { announcedAddress } : {}),
      portRange: { min: minPort, max: maxPort },
    })),
    enableUdp: true,
    enableTcp: true,
    preferUdp: true,
    initialAvailableOutgoingBitrate: 1_000_000,
    appData: { direction },
  })

  peer.transports.set(transport.id, transport)
  transport.on('dtlsstatechange', (state) => {
    if (state === 'closed') transport.close()
  })

  return {
    id: transport.id,
    direction,
    iceParameters: transport.iceParameters,
    iceCandidates: transport.iceCandidates,
    dtlsParameters: transport.dtlsParameters,
    sctpParameters: transport.sctpParameters,
  }
}

async function handleRequest(peer, method, data) {
  if (method === 'join') return joinRoom(peer, data)

  const room = peer.room
  if (!room) throw new Error('Join a room first.')

  if (method === 'createWebRtcTransport') {
    return createWebRtcTransport(peer, data)
  }

  if (method === 'connectTransport') {
    const transport = peer.transports.get(data.transportId)
    if (!transport) throw new Error('Transport not found.')
    await transport.connect({ dtlsParameters: data.dtlsParameters })
    return {}
  }

  if (method === 'produce') {
    const transport = peer.transports.get(data.transportId)
    if (!transport || transport.appData.direction === 'recv') {
      throw new Error('A send transport is required to publish media.')
    }

    const producer = await transport.produce({
      kind: data.kind,
      rtpParameters: data.rtpParameters,
      appData: { peerId: peer.id, userId: peer.userId },
    })
    peer.producers.set(producer.id, producer)
    producer.on('transportclose', () => peer.producers.delete(producer.id))
    notifyRoom(
      room,
      'new-producer',
      {
        producerId: producer.id,
        peerId: peer.id,
        displayName: peer.displayName,
        kind: producer.kind,
      },
      peer.id,
    )
    return { id: producer.id }
  }

  if (method === 'consume') {
    const transport = peer.transports.get(data.transportId)
    const producerPeer = [...room.peers.values()].find((item) => item.producers.has(data.producerId))
    const producer = producerPeer?.producers.get(data.producerId)
    if (!transport || transport.appData.direction === 'send' || !producer) {
      throw new Error('A valid producer and receive transport are required.')
    }
    if (!room.router.canConsume({ producerId: producer.id, rtpCapabilities: data.rtpCapabilities })) {
      throw new Error('This device cannot consume the requested media.')
    }

    const consumer = await transport.consume({
      producerId: producer.id,
      rtpCapabilities: data.rtpCapabilities,
      paused: true,
      appData: { peerId: producerPeer.id },
    })
    peer.consumers.set(consumer.id, consumer)
    consumer.on('transportclose', () => peer.consumers.delete(consumer.id))
    consumer.on('producerclose', () => {
      peer.consumers.delete(consumer.id)
      send(peer.socket, {
        type: 'notification',
        event: 'producer-closed',
        data: { producerId: producer.id, consumerId: consumer.id },
      })
    })

    return {
      id: consumer.id,
      producerId: producer.id,
      peerId: producerPeer.id,
      displayName: producerPeer.displayName,
      kind: consumer.kind,
      rtpParameters: consumer.rtpParameters,
      type: consumer.type,
      producerPaused: consumer.producerPaused,
    }
  }

  if (method === 'resumeConsumer') {
    const consumer = peer.consumers.get(data.consumerId)
    if (!consumer) throw new Error('Consumer not found.')
    await consumer.resume()
    return {}
  }

  if (method === 'setRecordingConsent') {
    if (typeof data.consented !== 'boolean') {
      throw new Error('Recording consent must be explicitly granted or withdrawn.')
    }
    peer.recordingConsent = data.consented
    notifyRecordingState(room)
    return getRecordingState(room, peer.id)
  }

  if (method === 'endMeeting') {
    if (peer.id !== room.hostPeerId) {
      throw new Error('Only the host can end this meeting for everyone.')
    }
    await endRoom(room, 'host-ended')
    return { ended: true }
  }

  if (method === 'leave') {
    await leaveRoom(peer)
    return {}
  }

  throw new Error('Unsupported SFU request.')
}

async function endRoom(room, reason) {
  if (room.ended) return
  room.ended = true
  endedRooms.add(room.id)
  rooms.delete(room.id)

  const peers = [...room.peers.values()]
  for (const peer of peers) {
    send(peer.socket, {
      type: 'notification',
      event: 'meeting-ended',
      data: { roomId: room.id, reason },
    })
    closePeer(peer)
    peer.room = null
    setTimeout(() => {
      if (peer.socket.readyState === 1) peer.socket.close(4001, 'Meeting ended.')
    }, 250).unref()
  }
  room.peers.clear()
  room.router.close()
}

async function leaveRoom(peer) {
  const room = peer.room
  if (!room) return

  if (peer.id === room.hostPeerId) {
    await endRoom(room, 'host-disconnected')
    return
  }

  closePeer(peer)
  room.peers.delete(peer.id)
  peer.room = null
  notifyRoom(room, 'peer-left', { peerId: peer.id })

  if (room.peers.size === 0) {
    room.router.close()
    rooms.delete(room.id)
  } else {
    notifyRecordingState(room)
  }
}

webSocketServer.on('connection', (socket, request) => {
  const origin = request.headers.origin
  if (origin && !allowedOrigins.has(origin)) {
    console.warn('SFU rejected WebSocket origin:', origin)
    socket.close(1008, 'Origin not allowed.')
    return
  }

  const peer = {
    id: randomUUID(),
    userId: null,
    displayName: '',
    recordingConsent: false,
    socket,
    room: null,
    transports: new Map(),
    producers: new Map(),
    consumers: new Map(),
  }
  let authenticated = false
  const authTimeout = setTimeout(() => socket.close(1008, 'Authentication required.'), 5000)

  socket.on('message', async (raw) => {
    let message
    try {
      message = JSON.parse(raw.toString())
    } catch {
      socket.close(1003, 'Invalid JSON.')
      return
    }

    if (!authenticated) {
      if (message.type !== 'auth' || typeof message.token !== 'string') {
        socket.close(1008, 'Authenticate before signaling.')
        return
      }
      try {
        const claims = verifyAccessToken(message.token)
        peer.userId = claims.sub
        authenticated = true
        clearTimeout(authTimeout)
        send(socket, { type: 'authenticated' })
      } catch {
        console.warn('SFU rejected an invalid or expired access token.')
        clearTimeout(authTimeout)
        socket.close(1008, 'Invalid or expired authentication token.')
      }
      return
    }

    if (message.type !== 'request' || typeof message.id !== 'string') return
    try {
      const data = await handleRequest(peer, message.method, message.data || {})
      send(socket, { type: 'response', id: message.id, ok: true, data })
    } catch (error) {
      send(socket, {
        type: 'response',
        id: message.id,
        ok: false,
        error: error instanceof Error ? error.message : 'SFU request failed.',
      })
    }
  })

  socket.on('close', () => {
    clearTimeout(authTimeout)
    void leaveRoom(peer)
  })
  socket.on('error', (error) => console.error('SFU WebSocket error', error.message))
})

httpServer.listen(port, '0.0.0.0', () => {
  console.log(`TriFlow mediasoup SFU listening on port ${port}`)
})

async function shutdown() {
  for (const room of rooms.values()) room.router.close()
  rooms.clear()
  mediaWorker.close()
  webSocketServer.close()
  httpServer.close()
}

process.on('SIGINT', () => void shutdown())
process.on('SIGTERM', () => void shutdown())
