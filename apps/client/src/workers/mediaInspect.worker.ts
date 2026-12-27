import { inspectMediaBlob } from '../lib/media/mediaInspector';

self.onmessage = async (event: MessageEvent<{ file: File }>) => {
  try {
    const info = await inspectMediaBlob(event.data.file, event.data.file.name);
    self.postMessage({ ok: true, info });
  } catch (err) {
    self.postMessage({
      ok: false,
      error: err instanceof Error ? err.message : 'Inspection error',
    });
  }
};
