export interface MediaDeviceOption {
  deviceId: string;
  label: string;
  kind: 'videoinput' | 'audioinput';
}

export type WebcamQualityTarget = '480p' | '720p';

const WEBCAM_CONSTRAINTS: Record<
  WebcamQualityTarget,
  { width: { ideal: number }; height: { ideal: number }; frameRate: { ideal: number; max: number } }
> = {
  '480p': { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 } },
  '720p': { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
};

export function mapMediaErrorToMessage(err: unknown, target: 'camera' | 'microphone'): string {
  if (!(err instanceof DOMException)) {
    return `Could not access ${target}. Check your browser permissions and device connection.`;
  }
  switch (err.name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return `${target === 'camera' ? 'Camera' : 'Microphone'} permission was denied. Allow access in your browser site settings and retry.`;
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return `No ${target} device was found on this computer.`;
    case 'NotReadableError':
    case 'TrackStartError':
      return `Your ${target} is currently in use by another application or could not start.`;
    case 'OverconstrainedError':
      return `Selected ${target} does not support the requested resolution.`;
    default:
      return `${target === 'camera' ? 'Camera' : 'Microphone'} initialization failed (${err.name}).`;
  }
}

export class LocalMediaService {
  private stream = new MediaStream();
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserSource: MediaStreamAudioSourceNode | null = null;
  private speakingTimer: number | null = null;
  private lastSpeaking = false;

  getStream(): MediaStream {
    return this.stream;
  }

  getVideoTrack(): MediaStreamTrack | null {
    return this.stream.getVideoTracks()[0] ?? null;
  }

  getAudioTrack(): MediaStreamTrack | null {
    return this.stream.getAudioTracks()[0] ?? null;
  }

  async enumerateDevices(): Promise<{
    cameras: MediaDeviceOption[];
    microphones: MediaDeviceOption[];
  }> {
    if (!navigator.mediaDevices?.enumerateDevices) {
      return { cameras: [], microphones: [] };
    }
    const devices = await navigator.mediaDevices.enumerateDevices();
    const cameras: MediaDeviceOption[] = [];
    const microphones: MediaDeviceOption[] = [];

    let camIdx = 1;
    let micIdx = 1;
    for (const dev of devices) {
      if (dev.kind === 'videoinput') {
        cameras.push({
          deviceId: dev.deviceId,
          label: dev.label || `Camera ${camIdx++}`,
          kind: 'videoinput',
        });
      } else if (dev.kind === 'audioinput') {
        microphones.push({
          deviceId: dev.deviceId,
          label: dev.label || `Microphone ${micIdx++}`,
          kind: 'audioinput',
        });
      }
    }

    return { cameras, microphones };
  }

  async enableCamera(params: {
    deviceId?: string;
    quality: WebcamQualityTarget;
    onEnded?: () => void;
  }): Promise<MediaStreamTrack> {
    const preset = WEBCAM_CONSTRAINTS[params.quality];
    const videoConstraint: MediaTrackConstraints = {
      ...preset,
      ...(params.deviceId ? { deviceId: { exact: params.deviceId } } : { facingMode: 'user' }),
    };

    const captured = await navigator.mediaDevices.getUserMedia({
      video: videoConstraint,
      audio: false,
    });

    const newTrack = captured.getVideoTracks()[0];
    if (!newTrack) {
      throw new Error('No video track returned by camera.');
    }

    this.stopVideoTrack();
    newTrack.onended = () => {
      this.stream.removeTrack(newTrack);
      params.onEnded?.();
    };
    this.stream.addTrack(newTrack);
    return newTrack;
  }

  stopVideoTrack(): void {
    for (const track of this.stream.getVideoTracks()) {
      track.onended = null;
      track.stop();
      this.stream.removeTrack(track);
    }
  }

  async enableMicrophone(params: {
    deviceId?: string;
    onSpeakingChange?: (speaking: boolean) => void;
    onEnded?: () => void;
  }): Promise<MediaStreamTrack> {
    const existing = this.getAudioTrack();
    if (existing && !params.deviceId) {
      existing.enabled = true;
      return existing;
    }

    const audioConstraint: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      ...(params.deviceId ? { deviceId: { exact: params.deviceId } } : {}),
    };

    const captured = await navigator.mediaDevices.getUserMedia({
      audio: audioConstraint,
      video: false,
    });

    const newTrack = captured.getAudioTracks()[0];
    if (!newTrack) {
      throw new Error('No audio track returned by microphone.');
    }

    this.stopAudioTrack();
    newTrack.onended = () => {
      this.stream.removeTrack(newTrack);
      this.stopSpeakingMonitor();
      params.onEnded?.();
    };
    this.stream.addTrack(newTrack);

    if (params.onSpeakingChange) {
      this.startSpeakingMonitor(newTrack, params.onSpeakingChange);
    }

    return newTrack;
  }

  setMicrophoneMuted(muted: boolean): void {
    const track = this.getAudioTrack();
    if (track) {
      track.enabled = !muted;
    }
  }

  stopAudioTrack(): void {
    this.stopSpeakingMonitor();
    for (const track of this.stream.getAudioTracks()) {
      track.onended = null;
      track.stop();
      this.stream.removeTrack(track);
    }
  }

  private startSpeakingMonitor(
    track: MediaStreamTrack,
    onSpeakingChange: (speaking: boolean) => void,
  ): void {
    this.stopSpeakingMonitor();
    if (typeof AudioContext === 'undefined') return;

    try {
      const ctx = new AudioContext();
      const source = ctx.createMediaStreamSource(new MediaStream([track]));
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.6;
      source.connect(analyser);

      const data = new Uint8Array(analyser.frequencyBinCount);
      this.audioCtx = ctx;
      this.analyserSource = source;
      this.analyser = analyser;

      let silenceTicks = 0;
      this.speakingTimer = window.setInterval(() => {
        if (!track.enabled || track.readyState !== 'live') {
          if (this.lastSpeaking) {
            this.lastSpeaking = false;
            onSpeakingChange(false);
          }
          return;
        }
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) {
          sum += data[i]!;
        }
        const avg = sum / data.length;
        const activeNow = avg > 16;

        if (activeNow) {
          silenceTicks = 0;
          if (!this.lastSpeaking) {
            this.lastSpeaking = true;
            onSpeakingChange(true);
          }
        } else {
          silenceTicks += 1;
          if (this.lastSpeaking && silenceTicks >= 4) {
            this.lastSpeaking = false;
            onSpeakingChange(false);
          }
        }
      }, 140);
    } catch {
      // Ignore Web Audio failures in restricted environments
    }
  }

  private stopSpeakingMonitor(): void {
    if (this.speakingTimer !== null) {
      clearInterval(this.speakingTimer);
      this.speakingTimer = null;
    }
    this.lastSpeaking = false;
    try {
      this.analyserSource?.disconnect();
    } catch {
      // Ignore
    }
    this.analyserSource = null;
    this.analyser = null;
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => undefined);
      this.audioCtx = null;
    }
  }

  dispose(): void {
    this.stopVideoTrack();
    this.stopAudioTrack();
  }
}
