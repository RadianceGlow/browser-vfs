export class CdpSession {
  #socket;
  #nextId = 1;
  #pending = new Map();
  #events = new Map();

  constructor(url) {
    this.url = url;
  }

  async connect() {
    this.#socket = new WebSocket(this.url);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.close();
        reject(Error("CDP connect timeout"));
      }, 6000);
      this.#socket.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      this.#socket.addEventListener("error", reject, { once: true });
    });
    this.#socket.addEventListener("close", () => {
      for (const p of this.#pending.values()) p.reject(Error("CDP disconnected"));
      this.#pending.clear();
    });
    this.#socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id !== undefined) {
        const pending = this.#pending.get(message.id);
        if (pending) {
          this.#pending.delete(message.id);
          if (message.error) pending.reject(new Error(`${message.error.code}: ${message.error.message}`));
          else pending.resolve(message.result);
        }
        return;
      }
      if (message.method) {
        const listeners = this.#events.get(message.method);
        if (listeners) for (const listener of listeners) listener(message.params);
      }
    });
    return this;
  }

  send(method, params = {}) {
    if (!this.#socket) throw new Error("CDP session is not connected");
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(Error("CDP timeout " + method));
      }, 12000);
      this.#pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.#socket.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, listener) {
    const listeners = this.#events.get(method) ?? new Set();
    listeners.add(listener);
    this.#events.set(method, listeners);
    return () => listeners.delete(listener);
  }

  close() {
    this.#socket?.close();
  }
}

export async function jsonEndpoint(port, path) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(4000) });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
}

export async function listTargets(port) {
  return jsonEndpoint(port, "/json/list");
}

export async function browserSession(port) {
  const version = await jsonEndpoint(port, "/json/version");
  return new CdpSession(version.webSocketDebuggerUrl).connect();
}

export async function evaluate(session, expression) {
  const result = await session.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  if (result.exceptionDetails) {
    throw new Error(
      result.exceptionDetails.exception?.description ??
        result.exceptionDetails.text ??
        "Runtime.evaluate failed",
    );
  }
  return result.result?.value;
}
