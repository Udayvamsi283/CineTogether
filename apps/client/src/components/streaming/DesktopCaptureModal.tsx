import React, { useEffect, useState } from 'react';
import { AlertTriangle, Monitor, RefreshCw, X } from 'lucide-react';
import { ModalDialog } from '@/components/common/ModalDialog';
import {
  getDesktopBridge,
  type DesktopCaptureSourceItem,
} from '@/lib/desktop/desktopBridge';

interface DesktopCaptureModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (sourceId: string, includeAudio: boolean) => void;
}

export const DesktopCaptureModal: React.FC<DesktopCaptureModalProps> = ({
  open,
  onClose,
  onConfirm,
}) => {
  const [sources, setSources] = useState<DesktopCaptureSourceItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [includeAudio, setIncludeAudio] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSources = async () => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    setLoading(true);
    setError(null);
    try {
      const items = await bridge.listCaptureSources();
      setSources(items);
      // Never auto-select the first screen/window; require explicit user choice
      setSelectedId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to enumerate screens or windows.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    let active = true;
    const bridge = getDesktopBridge();
    if (!bridge) return;
    Promise.resolve()
      .then(async () => {
        if (!active) return;
        setLoading(true);
        setError(null);
        const items = await bridge.listCaptureSources();
        if (!active) return;
        setSources(items);
        setSelectedId(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to enumerate screens or windows.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Choose Screen or Window to Share"
      subtitle="Select the exact display or application window you want to share."
      maxWidthClass="w-[min(94vw,48rem)]"
    >
      <div className="space-y-4 text-xs">
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold">Windows Audio Loopback Notice</p>
            <p className="text-[11px] leading-relaxed text-amber-100/90">
              Windows system loopback captures all desktop audio (including your friend&apos;s voice
              and notifications), which can cause echo. Use <strong>Video-only</strong> unless you
              explicitly need system audio with headphones/echo isolation.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 text-zinc-200">
            <input
              type="checkbox"
              checked={includeAudio}
              onChange={(e) => setIncludeAudio(e.target.checked)}
            />
            <span>Include Windows system loopback audio (unisolated)</span>
          </label>

          <button
            type="button"
            onClick={() => void loadSources()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 px-2.5 py-1.5 text-[11px] text-zinc-200 hover:bg-white/10"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh Sources
          </button>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-rose-200">
            {error}
          </div>
        )}

        <div className="ct-scroller grid max-h-80 grid-cols-2 gap-3 overflow-y-auto pr-1 sm:grid-cols-3">
          {sources.map((src) => {
            const active = selectedId === src.id;
            return (
              <button
                key={src.id}
                type="button"
                onClick={() => setSelectedId(src.id)}
                className={`flex flex-col overflow-hidden rounded-xl border text-left transition ${
                  active
                    ? 'border-violet-400 bg-violet-500/15 ring-2 ring-violet-400/50'
                    : 'border-white/10 bg-[#0b0b12] hover:border-white/25'
                }`}
              >
                <div className="aspect-video w-full bg-black">
                  {src.thumbnailDataUrl ? (
                    <img
                      src={src.thumbnailDataUrl}
                      alt={src.name}
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-zinc-500">
                      <Monitor className="h-6 w-6" aria-hidden="true" />
                    </div>
                  )}
                </div>
                <div className="p-2">
                  <span className="inline-block rounded bg-white/10 px-1.5 py-0.5 text-[9px] uppercase text-zinc-300">
                    {src.kind}
                  </span>
                  <p className="mt-1 truncate font-medium text-zinc-100" title={src.name}>
                    {src.name}
                  </p>
                </div>
              </button>
            );
          })}
        </div>

        <div className="flex justify-end gap-2 border-t border-white/10 pt-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded-xl border border-white/12 px-3.5 py-2 text-zinc-200 hover:bg-white/10"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Cancel
          </button>
          <button
            type="button"
            disabled={!selectedId}
            onClick={() => {
              if (selectedId) onConfirm(selectedId, includeAudio);
            }}
            className="rounded-xl bg-violet-600 px-4 py-2 font-semibold text-white hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-45"
          >
            Start Sharing Selected Source
          </button>
        </div>
      </div>
    </ModalDialog>
  );
};
