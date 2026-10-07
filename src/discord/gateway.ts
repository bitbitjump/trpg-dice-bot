type GatewayPayload = { op: number; d?: unknown; s?: number | null; t?: string | null };
type DispatchHandler = (eventName: string, data: any) => Promise<void> | void;

const GATEWAY_URL = "wss://gateway.discord.gg/?v=10&encoding=json";
const INTENTS = (1 << 0) | (1 << 9) | (1 << 15); // Guilds, GuildMessages, MessageContent

export class DiscordGateway {
  private socket?: WebSocket;
  private sequence: number | null = null;
  private sessionId?: string;
  private resumeGatewayUrl?: string;
  private heartbeat?: NodeJS.Timeout;
  private heartbeatAcknowledged = true;
  private reconnectAttempts = 0;
  private stopped = false;
  private started = false;
  private ready = false;
  private userLabel?: string;
  private readonly token: string;
  private readonly onDispatch: DispatchHandler;

  constructor(token: string, onDispatch: DispatchHandler) {
    this.token = token;
    this.onDispatch = onDispatch;
  }

  start(): void {
    if (this.started && !this.stopped) return;
    this.started = true;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.started = false;
    this.stopped = true;
    this.ready = false;
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.socket?.close(1000, "shutdown");
  }

  status(): { gatewayReady: boolean; user?: string } {
    return { gatewayReady: this.ready, user: this.userLabel };
  }

  private connect(): void {
    if (this.stopped) return;
    const url = this.resumeGatewayUrl ? `${this.resumeGatewayUrl}?v=10&encoding=json` : GATEWAY_URL;
    const socket = new WebSocket(url);
    this.socket = socket;

    socket.addEventListener("open", () => {
      console.log("Discord Gateway 已連線，等待 Hello");
    });
    socket.addEventListener("message", (event) => {
      void this.handlePayload(JSON.parse(String(event.data)) as GatewayPayload).catch((error) => {
        console.error("Gateway payload 處理失敗", error);
      });
    });
    socket.addEventListener("close", (event) => {
      this.ready = false;
      if (this.heartbeat) clearInterval(this.heartbeat);
      this.heartbeat = undefined;
      if ([4004, 4010, 4011, 4013, 4014].includes(event.code)) {
        console.error(`Gateway 發生不可恢復錯誤 ${event.code}：${event.reason}`);
        this.started = false;
        this.stopped = true;
        return;
      }
      this.scheduleReconnect();
    });
    socket.addEventListener("error", (error) => console.error("Gateway WebSocket 錯誤", error));
  }

  private async handlePayload(payload: GatewayPayload): Promise<void> {
    if (payload.s !== null && payload.s !== undefined) this.sequence = payload.s;
    switch (payload.op) {
      case 10: {
        const interval = (payload.d as { heartbeat_interval: number }).heartbeat_interval;
        this.heartbeatAcknowledged = true;
        this.heartbeat = setInterval(() => this.sendHeartbeat(), interval);
        setTimeout(() => this.sendHeartbeat(), Math.random() * interval);
        if (this.sessionId && this.sequence !== null) this.resume();
        else this.identify();
        break;
      }
      case 11:
        this.heartbeatAcknowledged = true;
        break;
      case 1:
        this.sendHeartbeat();
        break;
      case 7:
        this.socket?.close(4000, "server requested reconnect");
        break;
      case 9:
        this.sessionId = undefined;
        this.sequence = null;
        this.resumeGatewayUrl = undefined;
        this.socket?.close(4000, "invalid session");
        break;
      case 0:
        if (payload.t === "READY") {
          const ready = payload.d as { session_id: string; resume_gateway_url: string; user: { username: string; discriminator?: string } };
          this.sessionId = ready.session_id;
          this.resumeGatewayUrl = ready.resume_gateway_url;
          this.reconnectAttempts = 0;
          this.ready = true;
          this.userLabel = ready.user.discriminator && ready.user.discriminator !== "0"
            ? `${ready.user.username}#${ready.user.discriminator}`
            : ready.user.username;
          console.log(`Discord Bot ${this.userLabel} 已就緒`);
        }
        if (payload.t === "RESUMED") this.ready = true;
        if (payload.t) await this.onDispatch(payload.t, payload.d);
        break;
    }
  }

  private identify(): void {
    this.send({
      op: 2,
      d: {
        token: this.token,
        intents: INTENTS,
        properties: { os: process.platform, browser: "trpg-dice-bot", device: "trpg-dice-bot" },
      },
    });
  }

  private resume(): void {
    this.send({ op: 6, d: { token: this.token, session_id: this.sessionId, seq: this.sequence } });
  }

  private sendHeartbeat(): void {
    if (!this.heartbeatAcknowledged) {
      this.socket?.close(4000, "heartbeat was not acknowledged");
      return;
    }
    this.heartbeatAcknowledged = false;
    this.send({ op: 1, d: this.sequence });
  }

  private send(payload: unknown): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(payload));
  }

  private scheduleReconnect(): void {
    if (this.stopped) return;
    const delay = Math.min(30_000, 1_000 * 2 ** this.reconnectAttempts) + Math.random() * 1_000;
    this.reconnectAttempts += 1;
    console.log(`Gateway 將在 ${Math.ceil(delay)}ms 後重連`);
    setTimeout(() => this.connect(), delay);
  }
}
