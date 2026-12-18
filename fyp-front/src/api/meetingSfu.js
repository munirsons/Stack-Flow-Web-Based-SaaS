const sfuUrl = import.meta.env.VITE_SFU_WS_URL || 'ws://localhost:8001'

export function connectToMeetingSfu({
  roomId,
  displayName,
  token,
  localStream,
  onStatus,
  onParticipants,
  onRemoteStreams,
  onRecordingState,
  onMeetingEnded,
}) {
  const socket = new WebSocket(sfuUrl)
  const pendingRequests = new Map()
  const consumedProducerIds = new Set()
  const consumers = new Map()
  const notificationQueue = []
  let nextRequestId = 0
  let device
  let sendTransport
  let recvTransport
  let closed = false
  let meetingEnded = false

  const requestTimeout = 15000
  const participants = new Map()
  const remoteStreams = new Map()

  const publishParticipants = () => {
    onParticipants([...participants.values()])
  }

  const publishRemoteStreams = () => {
    onRemoteStreams(Object.fromEntries(remoteStreams))
  }

  const sendRequest = (method, data = {}) => new Promise((resolve, reject) => {
    if (socket.readyState !== WebSocket.OPEN) {
      reject(new Error('Meeting signaling is not connected.'))
      return
    }

    const id = String(++nextRequestId)
    const timeoutId = window.setTimeout(() => {
      pendingRequests.delete(id)
      reject(new Error(`Meeting request timed out: ${method}.`))
    }, requestTimeout)
    pendingRequests.set(id, {
      resolve: (value) => {
        window.clearTimeout(timeoutId)
        resolve(value)
      },
      reject: (error) => {
        window.clearTimeout(timeoutId)
        reject(error)
      },
    })
    socket.send(JSON.stringify({ type: 'request', id, method, data }))
  })

  const consumeProducer = async (producerInfo) => {
    if (!recvTransport || consumedProducerIds.has(producerInfo.producerId)) return
    consumedProducerIds.add(producerInfo.producerId)

    try {
      const consumerInfo = await sendRequest('consume', {
        producerId: producerInfo.producerId,
        transportId: recvTransport.id,
        rtpCapabilities: device.recvRtpCapabilities,
      })
      const consumer = await recvTransport.consume({
        id: consumerInfo.id,
        producerId: consumerInfo.producerId,
        kind: consumerInfo.kind,
        rtpParameters: consumerInfo.rtpParameters,
        appData: { peerId: consumerInfo.peerId, displayName: consumerInfo.displayName },
      })
      consumers.set(producerInfo.producerId, consumer)

      const stream = remoteStreams.get(consumerInfo.peerId) || new MediaStream()
      stream.addTrack(consumer.track)
      remoteStreams.set(consumerInfo.peerId, stream)
      publishRemoteStreams()

      consumer.on('transportclose', () => removeConsumer(producerInfo.producerId))
      consumer.on('trackended', () => removeConsumer(producerInfo.producerId))
      await sendRequest('resumeConsumer', { consumerId: consumer.id })
    } catch (error) {
      consumedProducerIds.delete(producerInfo.producerId)
      onStatus(error instanceof Error ? error.message : 'Could not receive participant media.')
    }
  }

  const removeConsumer = (producerId) => {
    const consumer = consumers.get(producerId)
    if (!consumer) return
    const peerId = consumer.appData.peerId
    consumer.close()
    consumers.delete(producerId)
    consumedProducerIds.delete(producerId)

    const stream = remoteStreams.get(peerId)
    if (stream) {
      stream.removeTrack(consumer.track)
      if (stream.getTracks().length === 0) remoteStreams.delete(peerId)
      publishRemoteStreams()
    }
  }

  const handleNotification = async ({ event, data }) => {
    if (event === 'peer-joined') {
      participants.set(data.peerId, { ...data, local: false })
      publishParticipants()
    } else if (event === 'peer-left') {
      participants.delete(data.peerId)
      for (const [producerId, consumer] of consumers) {
        if (consumer.appData.peerId === data.peerId) removeConsumer(producerId)
      }
      remoteStreams.delete(data.peerId)
      publishRemoteStreams()
      publishParticipants()
    } else if (event === 'new-producer') {
      if (!recvTransport) notificationQueue.push({ event, data })
      else await consumeProducer(data)
    } else if (event === 'producer-closed') {
      removeConsumer(data.producerId)
    } else if (event === 'recording-state') {
      onRecordingState({
        ...data,
        localPeerId: joinedPeerId,
        elapsedSeconds: (data.serverNow - data.meetingStartedAt) / 1000,
        receivedAt: performance.now(),
      })
    } else if (event === 'meeting-ended') {
      meetingEnded = true
      onMeetingEnded(data)
    }
  }

  let joinedPeerId = null

  const close = () => {
    if (closed) return
    closed = true
    sendTransport?.close()
    recvTransport?.close()
    for (const consumer of consumers.values()) consumer.close()
    consumers.clear()
    for (const track of localStream.getTracks()) track.stop()
    socket.close()
    for (const pending of pendingRequests.values()) {
      pending.reject(new Error('Meeting connection closed.'))
    }
    pendingRequests.clear()
  }

  const initializeMeeting = async () => {
    onStatus('Joining meeting…')
    const { Device } = await import('mediasoup-client')
    const joined = await sendRequest('join', { roomId, displayName })
    joinedPeerId = joined.peerId
    participants.set(joined.peerId, {
      peerId: joined.peerId,
      displayName: joined.displayName,
      local: true,
    })
    for (const participant of joined.peers) participants.set(participant.peerId, participant)
    publishParticipants()
    onRecordingState({
      ...joined.recording,
      localPeerId: joined.peerId,
      elapsedSeconds: (joined.recording.serverNow - joined.recording.meetingStartedAt) / 1000,
      receivedAt: performance.now(),
    })

    device = new Device()
    await device.load({ routerRtpCapabilities: joined.routerRtpCapabilities })

    const [sendOptions, recvOptions] = await Promise.all([
      sendRequest('createWebRtcTransport', { direction: 'send' }),
      sendRequest('createWebRtcTransport', { direction: 'recv' }),
    ])
    sendTransport = device.createSendTransport(sendOptions)
    recvTransport = device.createRecvTransport(recvOptions)

    const connectTransport = (transport) => {
      transport.on('connect', ({ dtlsParameters }, callback, errback) => {
        sendRequest('connectTransport', { transportId: transport.id, dtlsParameters })
          .then(callback)
          .catch(errback)
      })
      transport.on('connectionstatechange', (state) => {
        if (state === 'failed') onStatus('Media connection failed. Check SFU UDP/TCP ports and network settings.')
      })
    }
    connectTransport(sendTransport)
    connectTransport(recvTransport)

    sendTransport.on('produce', ({ kind, rtpParameters, appData }, callback, errback) => {
      sendRequest('produce', {
        transportId: sendTransport.id,
        kind,
        rtpParameters,
        appData,
      })
        .then(({ id }) => callback({ id }))
        .catch(errback)
    })

    for (const producer of joined.producers) await consumeProducer(producer)
    for (const notification of notificationQueue.splice(0)) {
      await handleNotification(notification)
    }

    for (const track of localStream.getTracks()) {
      await sendTransport.produce({ track, appData: { mediaTag: track.kind } })
    }

    onStatus('Connected to the meeting SFU.')
  }

  socket.onopen = () => {
    onStatus('Authenticating with meeting server…')
    socket.send(JSON.stringify({ type: 'auth', token }))
  }

  socket.onmessage = async ({ data }) => {
    let message
    try {
      message = JSON.parse(data)
    } catch {
      onStatus('Meeting server sent an invalid response.')
      return
    }

    if (message.type === 'authenticated') {
      initializeMeeting().catch((error) => {
        onStatus(error instanceof Error ? error.message : 'Could not join this meeting.')
      })
    } else if (message.type === 'response') {
      const pending = pendingRequests.get(message.id)
      if (!pending) return
      pendingRequests.delete(message.id)
      if (message.ok) pending.resolve(message.data)
      else pending.reject(new Error(message.error || 'Meeting request failed.'))
    } else if (message.type === 'notification') {
      try {
        await handleNotification(message)
      } catch {
        onStatus('Could not update meeting participants.')
      }
    }
  }

  socket.onerror = () => onStatus('Meeting SFU is unavailable. Start the mediasoup service.')
  socket.onclose = (event) => {
    if (!closed && !meetingEnded) {
      const reason = event.reason.trim()
      if (event.code === 1008 && /token/i.test(reason)) {
        onStatus('The meeting server rejected your sign-in token. Sign out and sign in again.')
      } else if (event.code === 1008 && /origin/i.test(reason)) {
        onStatus('The meeting server rejected this page address. Open the app at http://localhost:5173.')
      } else if (reason) {
        onStatus(`Meeting SFU connection closed (${event.code}): ${reason}`)
      } else if (event.code === 1006) {
        onStatus('Meeting SFU connection was interrupted. Check that the SFU is running at localhost:8001.')
      } else {
        onStatus(`Meeting SFU connection closed (${event.code}).`)
      }
    }
    for (const pending of pendingRequests.values()) {
      pending.reject(new Error('Meeting SFU connection closed.'))
    }
    pendingRequests.clear()
  }

  return {
    close,
    setRecordingConsent: (consented) => sendRequest('setRecordingConsent', { consented }),
    endMeeting: () => sendRequest('endMeeting'),
  }
}
