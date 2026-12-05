import { MAX_AUDIO_BYTES, MAX_AUDIO_MS } from './config.js';

const formats = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm'];
// Deja margen para el último bloque del codificador antes del límite de ocho segundos.
const captureMs = MAX_AUDIO_MS - 200;
const errors = {
  NotAllowedError: 'Permiso de micrófono denegado.',
  NotFoundError: 'No se encontró ningún micrófono.',
  NotReadableError: 'El micrófono está ocupado o no se puede leer.',
};

export class AudioManager {
  constructor({ frame, captured, failed, started }) {
    Object.assign(this, { frame, captured, failed, started });
  }

  async start(generation) {
    const run = { chunks: [], bytes: 0, generation };
    this.cancel();
    this.run = run;
    try {
      if (!navigator.mediaDevices?.getUserMedia || !globalThis.MediaRecorder) {
        throw new Error('La captura requiere HTTPS o loopback y un navegador compatible.');
      }
      const mimeType = formats.find(format => MediaRecorder.isTypeSupported(format));
      if (!mimeType) throw new Error('El navegador no ofrece un formato de audio compatible.');
      const Audio = globalThis.AudioContext ?? globalThis.webkitAudioContext;
      if (!Audio) throw new Error('Web Audio no está disponible.');
      run.context = new Audio();
      // Mantener el gesto explícito para Safari y otros navegadores móviles.
      void run.context.resume().catch(() => {});
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (this.run !== run) { stream.getTracks().forEach(track => track.stop()); return; }
      run.stream = stream;
      const analyser = run.context.createAnalyser();
      analyser.fftSize = 1024;
      run.context.createMediaStreamSource(stream).connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 64000 });
      run.recorder = recorder;
      recorder.ondataavailable = ({ data }) => {
        if (this.run !== run || !data.size) return;
        run.bytes += data.size;
        if (run.bytes > MAX_AUDIO_BYTES) {
          this.cancel();
          this.failed(generation, 'La grabación supera 2 MB.');
          return;
        }
        run.chunks.push(data);
      };
      recorder.onerror = () => {
        if (this.run !== run) return;
        this.cancel();
        this.failed(generation, 'Falló la grabación del micrófono.');
      };
      recorder.onstop = () => {
        if (this.run !== run) return;
        const blob = new Blob(run.chunks, { type: recorder.mimeType || mimeType });
        this.cancel();
        if (blob.size) this.captured(generation, blob);
        else this.failed(generation, 'La grabación está vacía.');
      };
      recorder.start(150);
      run.since = performance.now();
      run.limit = setTimeout(() => this.finish(), captureMs);
      this.started();
      const draw = () => {
        if (this.run !== run) return;
        analyser.getFloatTimeDomainData(samples);
        this.frame(samples, performance.now() - run.since);
        run.raf = requestAnimationFrame(draw);
      };
      draw();
    } catch (error) {
      if (this.run !== run) return;
      this.cancel();
      this.failed(generation, errors[error.name] ?? error.message);
    }
  }

  finish() {
    const run = this.run;
    if (run?.recorder?.state !== 'recording') return;
    clearTimeout(run.limit);
    run.recorder.stop();
    run.stream.getTracks().forEach(track => track.stop());
  }

  cancel() {
    const run = this.run;
    this.run = null;
    if (!run) return;
    clearTimeout(run.limit);
    cancelAnimationFrame(run.raf);
    if (run.recorder?.state === 'recording') run.recorder.stop();
    run.stream?.getTracks().forEach(track => track.stop());
    if (run.context?.state !== 'closed') void run.context?.close().catch(() => {});
  }
}
