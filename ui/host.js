// Replacing the entire Worker also disposes dynamically loaded plugin assemblies.
export class CompilerHost {
  constructor(onState) {
    this.onState = onState;
    this.pending = new Map();
    this.sequence = 0;
    this.start();
  }
  start() {
    this.ready = false;
    this.onState('loading');
    const worker = this.worker = new Worker('./compiler-worker.js', { type: 'module' });
    worker.onmessage = ({ data }) => {
      if (worker !== this.worker) return;
      if (data.ready) {
        this.ready = true;
        this.onState('ready');
      } else if (data.bootError) {
        this.fail(data.bootError);
      } else {
        const request = this.pending.get(data.id);
        if (!request) return;
        this.pending.delete(data.id);
        data.error ? request.reject(new Error(data.error)) : request.resolve(data.result);
      }
    };
    worker.onerror = event => {
      if (worker === this.worker) this.fail(event.message || 'Worker を起動できませんでした');
    };
  }
  request(action, source, offset) {
    if (!this.ready) return Promise.reject(new Error('実行環境を準備中です'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, action, source, offset });
    });
  }
  dispose(reason) {
    this.worker.terminate();
    this.worker = null;
    this.ready = false;
    for (const request of this.pending.values()) request.reject(new Error(reason));
    this.pending.clear();
  }
  fail(message) {
    this.dispose(message);
    this.onState('error', message);
  }
  restart(reason) {
    this.dispose(reason);
    this.start();
  }
}
