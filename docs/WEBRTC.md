# WebRTC Signaling & Media Architecture

## Dual PeerConnection Separation

CineTogether separates real-time communication from optional movie/screen streaming using two independent `RTCPeerConnection` instances per peer pair:

1. **`communication` channel**: Persistent bidirectional connection carrying webcam (`video`) and microphone (`audio`). Stays alive across viewing mode changes (`idle`, `synchronized_local`, `local_stream`, `screen_share`).
2. **`media` channel**: On-demand connection created only when `local_stream` or `screen_share` is active, and cleanly closed when stopping the stream or returning to `synchronized_local`.

## Perfect Negotiation & Collision Safety

`PeerConnectionManager` implements the standard WebRTC **Perfect Negotiation** pattern:
- Role assignment (`polite` vs `impolite`) is deterministic via `localParticipantId < remoteParticipantId`.
- Glare (simultaneous offers) is resolved cleanly: the `polite` peer rolls back via `setRemoteDescription(offer)`, while the `impolite` peer ignores the colliding offer.
- Every signaling message (`rtc:description`, `rtc:ice-candidate`, `rtc:restart`, `rtc:close`) carries `purpose` and `peerGeneration`. For the on-demand `media` channel, both Host and Guest share the server-authoritative `activeStream.mediaGeneration` as `peerGeneration` so restarts and replacements never fail due to mismatched local counters.
- ICE candidates arriving before `remoteDescription` is set are queued in `pendingCandidates` and flushed immediately once `setRemoteDescription` completes.
- Server-side handlers verify room membership and overwrite `fromParticipantId` from the authenticated socket session.

## Local File Streaming Capture Pipeline (Mode B)

1. Host selects a local file -> `<video>` waits for `canplay` / `loadeddata` with `videoWidth > 0`.
2. Host starts playback (`video.play()`) before calling `captureStream()`, awaiting `addtrack` if necessary so an active video track is guaranteed before signaling `media:stream-start`.
3. A per-element Web Audio graph (`WeakMap<HTMLVideoElement, ...>`) splits audio into `MediaStreamAudioDestinationNode` (full gain to guest) and `GainNode` (host personal volume/mute), avoiding `InvalidStateError` when replacing movies.
4. Receiver handles `ontrack` (even when `event.streams` is empty) and `addtrack` on the assembled `MediaStream` to bind/re-bind `srcObject` reliably.

## Audio Path Separation

- **Mode A (`synchronized_local`)**: Movie audio plays locally through `<video>`; remote voice plays through an independent `<audio>` element inside `WebcamBubbleLayer`. Local webcam preview `<video>` is always `muted`.
- **Mode B (`local_stream`)**: Host `<video>` audio is routed through a Web Audio `MediaElementAudioSourceNode` into two independent destinations:
  1. `MediaStreamAudioDestinationNode` at unity gain -> sent over the `media` WebRTC channel.
  2. `GainNode` -> `AudioContext.destination` -> controlled by host's personal movie volume/mute.
- **Audio Ducking**: Disabled by default. When enabled, reduces only the local user's movie volume while the remote friend's speaking indicator is active.

## STUN & TURN Credentials

- Configured via `STUN_URLS`, `TURN_URLS`, `TURN_SHARED_SECRET`, `TURN_CREDENTIAL_TTL_SECONDS` (or static `TURN_USERNAME`/`TURN_CREDENTIAL`).
- When `TURN_SHARED_SECRET` is set, the server issues short-lived Coturn REST API HMAC-SHA1 credentials at room join/create/resume time. The shared secret never leaves the server.
- Note: Direct P2P WebRTC exposes participants' IP addresses to each other unless traffic is relayed via TURN (`iceTransportPolicy` or NAT fallback).
