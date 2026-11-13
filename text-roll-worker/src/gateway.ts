const GATEWAY_URL = "wss://gateway.discord.gg/?v=10&encoding=json";
const INTENTS = (1 << 0) | (1 << 9) | (1 << 15);
const FATAL = new Set([4004, 4010, 4011, 4012, 4013, 4014]);
type Payload = { op: number; t?: string; s?: number | null; d?: any };
type SocketFactory = (url: string) => WebSocket;

export class TextRollGateway {
  private socket?: WebSocket;
  private heartbeat?: ReturnType<typeof setInterval>;
  private initialHeartbeat?: ReturnType<typeof setTimeout>;
  private handshakeTimeout?: ReturnType<typeof setTimeout>;
  private heartbeatPending = false;
  private sessionId?: string;
  private resumeUrl?: string;
  private sequence?: number;
  private retryAt = 0;
  private failures = 0;
  private lastIdentify = -Infinity;
  private ready = false;
  private fatal?: number;
  private readonly token: string;
  private readonly applicationId: string;
  private readonly onMessage: (payload: unknown) => void;
  private readonly connect: SocketFactory;
  private readonly now: () => number;
  private readonly jitter: () => number;

  constructor(
    token: string,
    applicationId: string,
    onMessage: (payload: unknown) => void,
    connect: SocketFactory = (url) => new WebSocket(url),
    now = Date.now,
    jitter = Math.random,
  ) {
    this.token = token;
    this.applicationId = applicationId;
    this.onMessage = onMessage;
    this.connect = connect;
    this.now = now;
    this.jitter = jitter;
  }

  status() { return { ready: this.ready, fatalCode: this.fatal ?? null }; }

  // The scheduled tick is a watchdog, not a request to Render. Keep one socket.
  tick(): void {
    if (this.socket || this.now() < this.retryAt || this.fatal) return;
    try {
      const socket = this.connect(this.resumeUrl ?? GATEWAY_URL);
      this.socket = socket;
      this.handshakeTimeout = setTimeout(() => this.close(socket, 4000, "handshake timeout"), 15_000);
      socket.addEventListener("message", (event) => {
        if (this.socket !== socket || typeof event.data !== "string") return;
        try { this.receive(socket, JSON.parse(event.data) as Payload); }
        catch { this.close(socket, 4000, "invalid gateway response"); }
      });
      socket.addEventListener("close", (event) => this.disconnected(socket, event.code));
      socket.addEventListener("error", () => this.close(socket, 4000, "gateway error"));
    } catch { this.backoff(); }
  }

  stop(): void {
    const socket = this.socket;
    this.socket = undefined;
    this.ready = false;
    this.clearTimers();
    this.clearSession();
    if (socket) {
      try { socket.close(1000, "disabled"); } catch { /* already gone */ }
    }
  }

  private receive(socket: WebSocket, payload: Payload): void {
    if (typeof payload.s === "number") this.sequence = payload.s;
    switch (payload.op) {
      case 10: {
        const interval = payload.d?.heartbeat_interval;
        if (!Number.isFinite(interval) || interval < 1_000 || interval > 120_000 || this.initialHeartbeat || this.heartbeat) {
          this.close(socket, 4000, "invalid hello"); return;
        }
        this.heartbeatPending = false;
        this.initialHeartbeat = setTimeout(() => {
          this.initialHeartbeat = undefined;
          if (this.socket !== socket) return;
          this.beat(socket);
          if (this.socket === socket) this.heartbeat = setInterval(() => this.beat(socket), interval);
        }, this.jitter() * interval);
        if (this.sessionId && this.sequence !== undefined) {
          this.send(socket, 6, { token: this.token, session_id: this.sessionId, seq: this.sequence });
        } else {
          if (this.now() - this.lastIdentify < 5_000) { this.close(socket, 4000, "identify backoff"); return; }
          this.lastIdentify = this.now();
          this.send(socket, 2, {
            token: this.token,
            intents: INTENTS,
            properties: { os: "cloudflare", browser: "dice-tower-text-roll", device: "dice-tower-text-roll" },
            presence: { since: null, activities: [], status: "online", afk: false },
          });
        }
        return;
      }
      case 11: this.heartbeatPending = false; return;
      case 1: this.beat(socket, true); return;
      case 7: this.close(socket, 4000, "reconnect"); return;
      case 9:
        if (payload.d !== true) this.clearSession();
        this.close(socket, 4000, "invalid session");
        return;
      case 0:
        if (payload.t === "READY") {
          if (payload.d?.user?.id !== this.applicationId) {
            this.fatal = 4004;
            this.close(socket, 4000, "unexpected bot");
            return;
          }
          if (typeof payload.d?.session_id !== "string") { this.close(socket, 4000, "invalid ready"); return; }
          this.sessionId = payload.d.session_id;
          this.resumeUrl = trustedResumeUrl(payload.d.resume_gateway_url);
          this.markReady();
        } else if (payload.t === "RESUMED") this.markReady();
        else if (payload.t === "MESSAGE_CREATE" && this.ready) this.onMessage(payload.d);
        return;
    }
  }

  private markReady(): void {
    clearTimeout(this.handshakeTimeout);
    this.handshakeTimeout = undefined;
    this.failures = 0;
    this.ready = true;
  }

  private beat(socket: WebSocket, requested = false): void {
    if (this.socket !== socket) return;
    if (this.heartbeatPending && !requested) { this.close(socket, 4000, "heartbeat timeout"); return; }
    this.heartbeatPending = true;
    this.send(socket, 1, this.sequence ?? null);
  }

  private send(socket: WebSocket, op: number, d: unknown): void {
    try { socket.send(JSON.stringify({ op, d })); }
    catch { this.close(socket, 4000, "send failure"); }
  }

  private close(socket: WebSocket, code: number, reason: string): void {
    this.disconnected(socket, code);
    try { socket.close(code, reason); } catch { /* already gone */ }
  }

  private disconnected(socket: WebSocket, code: number): void {
    if (this.socket !== socket) return;
    this.socket = undefined;
    this.ready = false;
    this.clearTimers();
    if (FATAL.has(code)) this.fatal = code;
    if (code === 4007 || code === 4009 || FATAL.has(code)) this.clearSession();
    this.backoff();
  }

  private backoff(): void {
    this.retryAt = this.now() + Math.min(600_000, 5_000 * 2 ** Math.min(this.failures++, 7));
  }

  private clearSession(): void {
    this.sessionId = undefined;
    this.resumeUrl = undefined;
    this.sequence = undefined;
  }

  private clearTimers(): void {
    clearInterval(this.heartbeat);
    clearTimeout(this.initialHeartbeat);
    clearTimeout(this.handshakeTimeout);
    this.heartbeat = this.initialHeartbeat = this.handshakeTimeout = undefined;
  }
}

function trustedResumeUrl(value: unknown): string {
  try {
    if (typeof value !== "string") return GATEWAY_URL;
    const url = new URL(value);
    if (url.protocol === "wss:" && /^gateway(?:-[a-z0-9-]+)?\.discord\.gg$/u.test(url.hostname)
      && !url.username && !url.password && !url.port) return `wss://${url.hostname}/?v=10&encoding=json`;
  } catch { /* use canonical Discord endpoint */ }
  return GATEWAY_URL;
}
