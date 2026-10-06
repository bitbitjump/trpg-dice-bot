export type ImportSession = {
  guildId: string;
  channelId: string;
  userId: string;
  name: string;
  replace: boolean;
  expiresAt: number;
};

export class ImportSessionStore {
  private readonly sessions = new Map<string, ImportSession>();
  private readonly lifetimeMs: number;

  constructor(lifetimeMs = 5 * 60 * 1_000) {
    this.lifetimeMs = lifetimeMs;
  }

  create(input: Omit<ImportSession, "expiresAt">): ImportSession {
    this.prune();
    const session = { ...input, expiresAt: Date.now() + this.lifetimeMs };
    this.sessions.set(this.key(input.guildId, input.channelId, input.userId), session);
    return session;
  }

  get(guildId: string, channelId: string, userId: string): ImportSession | undefined {
    this.prune();
    const key = this.key(guildId, channelId, userId);
    return this.sessions.get(key);
  }

  cancel(guildId: string, channelId: string, userId: string): boolean {
    return this.sessions.delete(this.key(guildId, channelId, userId));
  }

  private prune(): void {
    const now = Date.now();
    for (const [key, session] of this.sessions) {
      if (session.expiresAt <= now) this.sessions.delete(key);
    }
  }

  private key(guildId: string, channelId: string, userId: string): string {
    return `${guildId}:${channelId}:${userId}`;
  }
}
