import React, { useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  RotateCcw,
  Sliders,
  Users,
  Video,
  Volume2,
  Wifi,
} from 'lucide-react';
import { STREAMING_QUALITY_PRESETS, type StreamingQualityPreset } from '@cinetogether/shared';
import type {
  HardwareDecodingMode,
  HdrOutputMode,
  PlaybackEnginePreference,
} from '@cinetogether/media-engine';
import { ModalDialog } from '@/components/common/ModalDialog';
import { isDesktopEnvironment } from '@/lib/desktop/desktopBridge';
import { roomController } from '@/services/roomController';
import { useDiagnosticsStore } from '@/stores/useDiagnosticsStore';
import { useMediaStore } from '@/stores/useMediaStore';
import { usePlaybackStore } from '@/stores/usePlaybackStore';
import { selectRemoteParticipant, useRoomStore } from '@/stores/useRoomStore';
import { useUiStore } from '@/stores/useUiStore';

type SettingsTab =
  | 'general'
  | 'av'
  | 'sync'
  | 'streaming'
  | 'bubbles'
  | 'connection';

const TABS: Array<{ id: SettingsTab; label: string; icon: React.ReactNode }> = [
  { id: 'general', label: 'General', icon: <Sliders className="h-3.5 w-3.5" /> },
  { id: 'av', label: 'Audio & Communication', icon: <Volume2 className="h-3.5 w-3.5" /> },
  { id: 'sync', label: 'Synchronization', icon: <RefreshCw className="h-3.5 w-3.5" /> },
  { id: 'streaming', label: 'Streaming', icon: <Video className="h-3.5 w-3.5" /> },
  { id: 'bubbles', label: 'Webcam Bubbles', icon: <Users className="h-3.5 w-3.5" /> },
  { id: 'connection', label: 'Connection', icon: <Wifi className="h-3.5 w-3.5" /> },
];

export const SettingsModal: React.FC = () => {
  const open = useUiStore((s) => s.settingsOpen);
  const setOpen = useUiStore((s) => s.setSettingsOpen);
  const [activeTab, setActiveTab] = useState<SettingsTab>('av');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [serverUrlDraft, setServerUrlDraft] = useState('');

  const desktopRuntime = useMediaStore((s) => s.desktopRuntime);
  const [serverSavedMsg, setServerSavedMsg] = useState<string | null>(null);

  const snapshot = useRoomStore((s) => s.snapshot);
  const participantId = useRoomStore((s) => s.participantId);
  const turnConfigured = useRoomStore((s) => s.turnConfigured);
  const turnProvider = useRoomStore((s) => s.turnProvider);
  const iceWarning = useRoomStore((s) => s.iceWarning);
  const remoteParticipant = useRoomStore(selectRemoteParticipant);
  const isHost = snapshot?.hostParticipantId === participantId;

  const ui = useUiStore();
  const media = useMediaStore();
  const playback = usePlaybackStore();
  const diagnostics = useDiagnosticsStore();

  return (
    <ModalDialog
      open={open}
      onClose={() => setOpen(false)}
      title="Theatre Settings"
      subtitle="Personal preferences are saved locally; room sync rules are controlled by the host."
      maxWidthClass="w-[min(94vw,46rem)]"
    >
      <div className="flex flex-col gap-5 sm:flex-row">
        {/* Section Tabs */}
        <nav aria-label="Settings sections" className="flex flex-wrap gap-1 sm:w-44 sm:flex-col">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium transition ${
                activeTab === t.id
                  ? 'bg-violet-600 text-white'
                  : 'text-zinc-400 hover:bg-white/6 hover:text-zinc-100'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </nav>

        {/* Tab Body */}
        <div className="flex-1 space-y-4 text-xs">
          {activeTab === 'general' && (
            <div className="space-y-4">
              <div>
                <label htmlFor="settings-display-name" className="mb-1 block font-medium text-zinc-200">
                  Saved Display Name
                </label>
                <input
                  id="settings-display-name"
                  type="text"
                  maxLength={40}
                  value={ui.displayName}
                  onChange={(e) => ui.setDisplayName(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-[#0b0b12] px-3 py-2 text-zinc-100"
                />
              </div>

              <label className="flex items-center justify-between rounded-xl border border-white/8 bg-[#0b0b12] px-3.5 py-2.5">
                <span className="text-zinc-200">Theatre Mode (Hide top chrome)</span>
                <input
                  type="checkbox"
                  checked={ui.theatreMode}
                  onChange={(e) => ui.setTheatreMode(e.target.checked)}
                />
              </label>

              <div className="rounded-xl border border-white/8 bg-[#0b0b12] p-3.5">
                <h2 className="mb-2 font-semibold text-zinc-200">Keyboard Shortcuts</h2>
                <dl className="grid grid-cols-2 gap-y-1 text-[11px] text-zinc-400">
                  <dt>Play / Pause</dt>
                  <dd className="text-right font-mono text-zinc-200">Space</dd>
                  <dt>Seek -10s / +10s</dt>
                  <dd className="text-right font-mono text-zinc-200">← / →</dd>
                  <dt>Movie Volume</dt>
                  <dd className="text-right font-mono text-zinc-200">↑ / ↓</dd>
                  <dt>Mute Movie</dt>
                  <dd className="text-right font-mono text-zinc-200">M</dd>
                  <dt>Fullscreen</dt>
                  <dd className="text-right font-mono text-zinc-200">F</dd>
                  <dt>Toggle Camera / Mic</dt>
                  <dd className="text-right font-mono text-zinc-200">C / V</dd>
                  <dt>Push-to-Talk (when armed)</dt>
                  <dd className="text-right font-mono text-zinc-200">Hold S</dd>
                  <dt>Hide / Show Webcam Bubbles</dt>
                  <dd className="text-right font-mono text-zinc-200">H</dd>
                  <dt>Resize Hovered Bubble</dt>
                  <dd className="text-right font-mono text-zinc-200">Ctrl + Scroll</dd>
                </dl>
              </div>

              {isDesktopEnvironment() && (
                <div className="space-y-3 rounded-xl border border-white/8 bg-[#0b0b12] p-3.5">
                  <p className="font-semibold text-zinc-200">Desktop Native Playback Preferences</p>
                  <label className="flex items-center justify-between gap-3">
                    <span>Playback Engine</span>
                    <select
                      value={ui.playbackEnginePreference}
                      onChange={(e) => {
                        const pref = e.target.value as PlaybackEnginePreference;
                        ui.setPlaybackEnginePreference(pref);
                        void roomController.updateDesktopSettings({
                          playbackEnginePreference: pref,
                        });
                      }}
                      className="rounded-lg border border-white/12 bg-[#12121b] px-2 py-1 text-zinc-100"
                    >
                      <option value="auto">Auto (Prefer Native mpv)</option>
                      <option value="native_mpv">Native mpv</option>
                      <option value="browser">Browser HTML5</option>
                    </select>
                  </label>
                  <label className="flex items-center justify-between gap-3">
                    <span>Hardware Decoding</span>
                    <select
                      value={ui.hwdec}
                      onChange={(e) => {
                        const hwdec = e.target.value as HardwareDecodingMode;
                        ui.setHwdec(hwdec);
                        void roomController.updateDesktopSettings({ hwdec });
                      }}
                      className="rounded-lg border border-white/12 bg-[#12121b] px-2 py-1 text-zinc-100"
                    >
                      <option value="auto-safe">Auto (Hardware Safe)</option>
                      <option value="yes">Enabled (Force Hardware)</option>
                      <option value="no">Disabled (Software Decode)</option>
                    </select>
                  </label>
                  <label className="flex items-center justify-between gap-3">
                    <span>HDR Output Preference</span>
                    <select
                      value={ui.hdrMode}
                      onChange={(e) => {
                        const hdrMode = e.target.value as HdrOutputMode;
                        ui.setHdrMode(hdrMode);
                        void roomController.updateDesktopSettings({ hdrMode });
                      }}
                      className="rounded-lg border border-white/12 bg-[#12121b] px-2 py-1 text-zinc-100"
                    >
                      <option value="auto">Auto</option>
                      <option value="passthrough">Passthrough (HDR Display)</option>
                      <option value="tonemap">Tone-map HDR → SDR</option>
                    </select>
                  </label>
                </div>
              )}

              <button
                type="button"
                onClick={() => ui.resetPreferences()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/12 px-3 py-2 text-zinc-300 hover:bg-white/8"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Reset Local Preferences
              </button>
            </div>
          )}

          {activeTab === 'av' && (
            <div className="space-y-3.5">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="settings-camera" className="mb-1 block font-medium text-zinc-300">
                    Camera Device
                  </label>
                  <select
                    id="settings-camera"
                    value={media.selectedCameraId}
                    onChange={(e) => void roomController.switchCameraDevice(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-[#0b0b12] px-2.5 py-2 text-zinc-100"
                  >
                    <option value="">Default Camera</option>
                    {media.cameras.map((cam) => (
                      <option key={cam.deviceId} value={cam.deviceId}>
                        {cam.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="settings-mic" className="mb-1 block font-medium text-zinc-300">
                    Microphone Device
                  </label>
                  <select
                    id="settings-mic"
                    value={media.selectedMicrophoneId}
                    onChange={(e) => void roomController.switchMicrophoneDevice(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-[#0b0b12] px-2.5 py-2 text-zinc-100"
                  >
                    <option value="">Default Microphone</option>
                    {media.microphones.map((mic) => (
                      <option key={mic.deviceId} value={mic.deviceId}>
                        {mic.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => void roomController.refreshDevices()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] text-zinc-300 hover:bg-white/8"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  Refresh Devices
                </button>
                <label className="flex items-center gap-2 text-zinc-300">
                  <span>Webcam Quality:</span>
                  <select
                    value={ui.webcamQuality}
                    onChange={(e) =>
                      void roomController.updateWebcamQuality(e.target.value as '480p' | '720p')
                    }
                    className="rounded-lg border border-white/10 bg-[#0b0b12] px-2 py-1 text-zinc-100"
                  >
                    <option value="480p">480p (Low Latency)</option>
                    <option value="720p">720p HD</option>
                  </select>
                </label>
              </div>

              <div className="space-y-2.5 rounded-xl border border-white/8 bg-[#0b0b12] p-3.5">
                <label className="flex items-center justify-between gap-3">
                  <span>Personal Movie Volume ({Math.round(ui.movieVolume * 100)}%)</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={ui.movieVolume}
                    onChange={(e) => ui.setMovieVolume(Number(e.target.value))}
                    className="ct-slider w-36"
                  />
                </label>

                <label className="flex items-center justify-between gap-3">
                  <span>Friend Voice Volume ({Math.round(ui.voiceVolume * 100)}%)</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={ui.voiceVolume}
                    onChange={(e) => ui.setVoiceVolume(Number(e.target.value))}
                    className="ct-slider w-36"
                  />
                </label>

                {remoteParticipant && (
                  <label className="flex items-center justify-between gap-3">
                    <span>Mute {remoteParticipant.displayName}&apos;s Mic</span>
                    <input
                      type="checkbox"
                      checked={Boolean(ui.participantMuted[remoteParticipant.id])}
                      onChange={(e) =>
                        ui.setParticipantMuted(remoteParticipant.id, e.target.checked)
                      }
                    />
                  </label>
                )}

                <label className="flex items-center justify-between gap-3">
                  <span>Notification Chime ({Math.round(ui.notificationVolume * 100)}%)</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={ui.notificationVolume}
                    onChange={(e) => ui.setNotificationVolume(Number(e.target.value))}
                    className="ct-slider w-36"
                  />
                </label>
              </div>

              <label className="flex items-center justify-between gap-4 rounded-xl border border-violet-500/25 bg-violet-500/8 px-3.5 py-2.5">
                <div>
                  <span className="block font-medium text-zinc-100">
                    Movie Mode Microphone (Push-to-Talk)
                  </span>
                  <span className="text-[11px] text-zinc-400">
                    Keep your microphone muted while watching movies. Press and hold S to speak,
                    and release S to mute automatically.
                  </span>
                </div>
                <input
                  type="checkbox"
                  data-testid="push-to-talk-toggle"
                  checked={ui.pushToTalkEnabled}
                  onChange={(e) => roomController.setPushToTalkEnabled(e.target.checked)}
                />
              </label>

              <label className="flex items-center justify-between rounded-xl border border-white/8 bg-[#0b0b12] px-3.5 py-2.5">
                <div>
                  <span className="block font-medium text-zinc-200">
                    Audio Ducking (Personal)
                  </span>
                  <span className="text-[11px] text-zinc-400">
                    Gently lowers your movie volume while your friend speaks (headphones recommended)
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={ui.audioDucking}
                  onChange={(e) => ui.setAudioDucking(e.target.checked)}
                />
              </label>

              <label className="flex items-center justify-between rounded-xl border border-white/8 bg-[#0b0b12] px-3.5 py-2.5">
                <span className="text-zinc-200">Mirror Local Webcam Preview</span>
                <input
                  type="checkbox"
                  checked={ui.mirrorSelfPreview}
                  onChange={(e) => ui.setMirrorSelfPreview(e.target.checked)}
                />
              </label>
            </div>
          )}

          {activeTab === 'sync' && (
            <div className="space-y-3.5">
              <label className="flex items-center justify-between rounded-xl border border-white/8 bg-[#0b0b12] px-3.5 py-2.5">
                <div>
                  <span className="block font-medium text-zinc-200">Shared Playback Controls</span>
                  <span className="text-[11px] text-zinc-400">
                    Allow guest to play, pause, and seek in Synced Local mode
                  </span>
                </div>
                <input
                  type="checkbox"
                  disabled={!isHost}
                  checked={Boolean(snapshot?.permissions.sharedPlaybackControls)}
                  onChange={(e) =>
                    void roomController.updatePermissions({
                      sharedPlaybackControls: e.target.checked,
                    })
                  }
                />
              </label>

              <label className="flex items-center justify-between rounded-xl border border-white/8 bg-[#0b0b12] px-3.5 py-2.5">
                <div>
                  <span className="block font-medium text-zinc-200">
                    Pause Together on Buffering
                  </span>
                  <span className="text-[11px] text-zinc-400">
                    Disabled by default; opt-in to pause both viewers after 2.5s of sustained
                    starvation
                  </span>
                </div>
                <input
                  type="checkbox"
                  disabled={!isHost}
                  checked={Boolean(snapshot?.permissions.pauseTogetherOnBuffering)}
                  onChange={(e) =>
                    void roomController.updatePermissions({
                      pauseTogetherOnBuffering: e.target.checked,
                    })
                  }
                />
              </label>

              <label className="flex items-center justify-between rounded-xl border border-sky-500/25 bg-sky-500/10 px-3.5 py-2.5">
                <div>
                  <span className="block font-medium text-sky-200">
                    Native Playback Test (Diagnostic)
                  </span>
                  <span className="text-[11px] text-sky-300/80">
                    Disables sync corrections and background hashing to test raw local browser
                    decoding
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={playback.nativePlaybackTest}
                  onChange={(e) => {
                    playback.setNativePlaybackTest(e.target.checked);
                    if (e.target.checked) roomController.pauseFileHashingForPlayback();
                    else roomController.resumeFileHashingIfPaused();
                  }}
                />
              </label>

              <div className="flex items-center justify-between rounded-xl border border-white/8 bg-[#0b0b12] p-3.5">
                <div>
                  <p className="font-medium text-zinc-200">
                    Status: <span className="capitalize text-violet-300">{playback.syncStatus}</span>
                  </p>
                  <p className="text-[11px] text-zinc-400">
                    Estimated drift: {playback.estimatedDriftMs ?? 'N/A'} ms · Clock RTT:{' '}
                    {diagnostics.clockSync.rttMs ?? 'N/A'} ms
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void roomController.runClockSyncBurst(5)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-3 py-2 font-semibold text-white hover:bg-violet-500"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Resync Clock
                </button>
              </div>
            </div>
          )}

          {activeTab === 'streaming' && (
            <div className="space-y-3.5">
              <div>
                <label htmlFor="settings-stream-quality" className="mb-1 block font-medium text-zinc-200">
                  Requested Quality Target (Modes B & C)
                </label>
                <select
                  id="settings-stream-quality"
                  value={ui.preferredStreamQuality}
                  onChange={(e) => {
                    const q = e.target.value as StreamingQualityPreset;
                    ui.setPreferredStreamQuality(q);
                    void roomController.applyMediaStreamQuality(q);
                  }}
                  className="w-full rounded-xl border border-white/10 bg-[#0b0b12] px-3 py-2 text-zinc-100"
                >
                  {(Object.keys(STREAMING_QUALITY_PRESETS) as StreamingQualityPreset[]).map((k) => (
                    <option key={k} value={k}>
                      {STREAMING_QUALITY_PRESETS[k].label} (
                      {Math.round(STREAMING_QUALITY_PRESETS[k].minBitrateBps / 1_000_000)}–
                      {Math.round(STREAMING_QUALITY_PRESETS[k].maxBitrateBps / 1_000_000)} Mbps)
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-zinc-400">
                  Bitrate settings are upper WebRTC encoder budgets. Congestion control adapts
                  dynamically to network conditions.
                </p>
              </div>

              <div className="rounded-xl border border-white/8 bg-[#0b0b12] p-3.5">
                <p className="font-medium text-zinc-200">Achieved Stream Quality</p>
                <p className="mt-1 text-[11px] text-zinc-400">
                  Resolution:{' '}
                  {diagnostics.mediaStats?.videoWidth && diagnostics.mediaStats?.videoHeight
                    ? `${diagnostics.mediaStats.videoWidth}×${diagnostics.mediaStats.videoHeight}`
                    : 'N/A'}{' '}
                  · FPS: {diagnostics.mediaStats?.framesPerSecond ?? 'N/A'} · Send:{' '}
                  {diagnostics.mediaStats?.sendBitrateKbps ?? 'N/A'} kbps · Recv:{' '}
                  {diagnostics.mediaStats?.receiveBitrateKbps ?? 'N/A'} kbps
                </p>
              </div>

              <button
                type="button"
                onClick={() => setShowAdvanced(!showAdvanced)}
                className="inline-flex items-center gap-1.5 text-[11px] font-medium text-violet-300 hover:underline"
              >
                {showAdvanced ? (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Advanced Bitrate Override
              </button>

              {showAdvanced && (
                <div className="rounded-xl border border-white/8 bg-[#0b0b12] p-3.5">
                  <label className="flex items-center justify-between gap-3">
                    <span>
                      Custom Max Video Bitrate (
                      {ui.customStreamBitrateMbps
                        ? `${ui.customStreamBitrateMbps} Mbps`
                        : 'Preset default'}
                      )
                    </span>
                    <input
                      type="range"
                      min={1}
                      max={35}
                      step={1}
                      value={ui.customStreamBitrateMbps ?? 8}
                      onChange={(e) => {
                        ui.setCustomStreamBitrateMbps(Number(e.target.value));
                        void roomController.applyMediaStreamQuality(ui.preferredStreamQuality);
                      }}
                      className="ct-slider w-36"
                    />
                  </label>
                  {ui.customStreamBitrateMbps !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        ui.setCustomStreamBitrateMbps(null);
                        void roomController.applyMediaStreamQuality(ui.preferredStreamQuality);
                      }}
                      className="mt-2 text-[11px] text-zinc-400 hover:text-zinc-200"
                    >
                      Clear override (use preset budget)
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'bubbles' && (
            <div className="space-y-3.5">
              <label className="flex items-center justify-between rounded-xl border border-white/8 bg-[#0b0b12] px-3.5 py-2.5">
                <span>Default Bubble Diameter ({ui.defaultBubbleSize}px)</span>
                <input
                  type="range"
                  min={70}
                  max={240}
                  step={4}
                  value={ui.defaultBubbleSize}
                  onChange={(e) => ui.setDefaultBubbleSize(Number(e.target.value))}
                  className="ct-slider w-36"
                />
              </label>

              <label className="flex items-center justify-between rounded-xl border border-white/8 bg-[#0b0b12] px-3.5 py-2.5">
                <span>Show Active Speaker Ring</span>
                <input
                  type="checkbox"
                  checked={ui.showSpeakingRing}
                  onChange={(e) => ui.setShowSpeakingRing(e.target.checked)}
                />
              </label>

              <label className="flex items-center justify-between rounded-xl border border-white/8 bg-[#0b0b12] px-3.5 py-2.5">
                <span>Hide Self Preview Bubble</span>
                <input
                  type="checkbox"
                  checked={ui.hideSelfBubble}
                  onChange={(e) => ui.setHideSelfBubble(e.target.checked)}
                />
              </label>

              <label className="flex items-center justify-between rounded-xl border border-white/8 bg-[#0b0b12] px-3.5 py-2.5">
                <span>Hide All Webcam Bubbles (Shortcut: H)</span>
                <input
                  type="checkbox"
                  checked={ui.bubblesGloballyHidden}
                  onChange={(e) => ui.setBubblesGloballyHidden(e.target.checked)}
                />
              </label>

              <button
                type="button"
                onClick={() => ui.resetBubblePositions()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-white/6 px-3.5 py-2 font-medium text-zinc-200 hover:bg-white/12"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Reset & Restore All Bubble Positions
              </button>
            </div>
          )}

          {activeTab === 'connection' && (
            <div className="space-y-3.5">
              <div className="rounded-xl border border-white/8 bg-[#0b0b12] p-3.5">
                <p className="font-medium text-zinc-200">
                  WebRTC Path:{' '}
                  <span className="text-violet-300">
                    {diagnostics.communicationStats?.isRelayed === true
                      ? `TURN Relayed (${diagnostics.communicationStats.localCandidateType ?? 'relay'})`
                      : diagnostics.communicationStats?.isRelayed === false
                        ? `Direct P2P (${diagnostics.communicationStats.localCandidateType ?? 'host/srflx'})`
                        : 'Pending / Single Participant'}
                  </span>
                </p>
                <p className="mt-1 text-[11px] text-zinc-400">
                  Communication ICE / Peer: {media.commIceState} / {media.commConnectionState} ·
                  Media stream ICE / Peer: {media.mediaIceState} / {media.mediaConnectionState}
                </p>
                <p className="mt-1 text-[11px] text-zinc-400">
                  TURN Relay: {turnConfigured ? `Configured (${turnProvider})` : 'Not configured (STUN only)'}
                </p>
              </div>

              {iceWarning && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-200">
                  {iceWarning}
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void roomController.reconnectMedia()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-3.5 py-2 font-semibold text-white hover:bg-violet-500"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Reconnect WebRTC Media
                </button>
                <button
                  type="button"
                  onClick={() => {
                    ui.setDiagnosticsOpen(true);
                    setOpen(false);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/12 px-3.5 py-2 text-zinc-200 hover:bg-white/8"
                >
                  <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                  Open Full Diagnostics
                </button>
              </div>

              <label className="flex items-center justify-between gap-3 rounded-xl border border-white/8 bg-[#0b0b12] px-3.5 py-2.5">
                <div>
                  <span className="block font-medium text-zinc-200">
                    Developer: Force TURN Relay
                  </span>
                  <span className="text-[11px] text-zinc-400">
                    Sets iceTransportPolicy: &quot;relay&quot; to test cross-network TURN traversal
                  </span>
                </div>
                <input
                  type="checkbox"
                  disabled={!turnConfigured && !media.forceTurnRelay}
                  checked={media.forceTurnRelay}
                  onChange={(e) => void roomController.setForceTurnRelay(e.target.checked)}
                />
              </label>

              {isDesktopEnvironment() && (
                <div className="space-y-2 rounded-xl border border-white/8 bg-[#0b0b12] p-3.5">
                  <label htmlFor="settings-server-url" className="block font-medium text-zinc-200">
                    Signaling Server URL (Render or Local Dev)
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="settings-server-url"
                      type="url"
                      placeholder={desktopRuntime?.serverUrl || 'https://your-service.onrender.com'}
                      value={serverUrlDraft || desktopRuntime?.serverUrl || ''}
                      onChange={(e) => setServerUrlDraft(e.target.value)}
                      className="flex-1 rounded-xl border border-white/10 bg-[#08080e] px-3 py-1.5 text-zinc-100"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        void roomController
                          .updateDesktopSettings({
                            serverUrl: serverUrlDraft || desktopRuntime?.serverUrl,
                          })
                          .then(() => {
                            setServerSavedMsg('Server URL updated.');
                            window.setTimeout(() => setServerSavedMsg(null), 2500);
                          })
                          .catch((err) => {
                            setServerSavedMsg(
                              err instanceof Error ? err.message : 'Invalid URL.',
                            );
                          });
                      }}
                      className="rounded-xl bg-violet-600 px-3 py-1.5 font-semibold text-white hover:bg-violet-500"
                    >
                      Save
                    </button>
                  </div>
                  {serverSavedMsg && (
                    <p className="text-[11px] text-violet-300">{serverSavedMsg}</p>
                  )}
                </div>
              )}

              <p className="text-[11px] leading-relaxed text-zinc-400">
                If direct peer-to-peer fails across different internet networks or symmetric NAT,
                configure Metered Open Relay (`TURN_PROVIDER=metered` + `METERED_APP_NAME` +
                `METERED_API_KEY`) or self-hosted Coturn (`TURN_URLS` + `TURN_SHARED_SECRET`) on
                your CineTogether server.
              </p>
            </div>
          )}
        </div>
      </div>
    </ModalDialog>
  );
};
