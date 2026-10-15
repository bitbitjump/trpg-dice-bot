import type { IncomingMessage, ServerResponse } from "node:http";
import { interactionCreatedAt, verifyDiscordSignature } from "./interaction-signature.ts";

export type HttpInteractionOptions = {
  publicKey: string;
  applicationId: string;
  dispatch(interaction: unknown): Promise<void>;
};

// Only metadata stays in memory. Never queue, persist or replay an interaction body/token.
export function createHttpInteractionHandler(options: HttpInteractionOptions) {
  const accepted = new Map<string, number>();
  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 256 * 1_024) { response.writeHead(413).end(); return; }
      chunks.push(Buffer.from(chunk));
    }
    const body = Buffer.concat(chunks).toString("utf8");
    const signature = singleHeader(request, "x-signature-ed25519");
    const timestamp = singleHeader(request, "x-signature-timestamp");
    if (!await verifyDiscordSignature(body, options.publicKey, signature, timestamp)) {
      response.writeHead(401).end(); return;
    }
    let interaction: { id?: string; application_id?: string; type?: number; token?: string };
    try { interaction = JSON.parse(body); } catch { response.writeHead(400).end(); return; }
    if (!interaction || interaction.application_id !== options.applicationId) { response.writeHead(403).end(); return; }
    if (interaction.type === 1) {
      response.writeHead(200, { "Content-Type": "application/json" }).end('{"type":1}'); return;
    }
    const now = Date.now();
    const createdAt = interactionCreatedAt(interaction.id ?? "");
    const deadline = Number(singleHeader(request, "x-dice-deliver-by"));
    // The edge budget is intentionally much shorter than Discord's 3-second ACK window.
    // A request delayed by Render cold-start must NOT execute later.
    if (!Number.isFinite(createdAt) || createdAt > now + 1_000 || now - createdAt > 2_200
      || !Number.isFinite(deadline) || deadline < now || deadline > now + 2_200) {
      response.writeHead(409).end(); return;
    }
    if (![2, 3, 4, 5].includes(interaction.type ?? 0) || typeof interaction.token !== "string" || !interaction.token) {
      response.writeHead(400).end(); return;
    }
    for (const [id, expires] of accepted) if (expires < now) accepted.delete(id);
    if (accepted.has(interaction.id!)) { response.writeHead(202).end(); return; }
    if (accepted.size >= 10_000) { response.writeHead(503).end(); return; }
    accepted.set(interaction.id!, now + 5 * 60_000);
    // Discord explicitly supports HTTP receipt + REST callbacks with an empty 202.
    // Existing handlers keep their own public/private replies, modal ACKs and deferrals.
    response.writeHead(202, { "Cache-Control": "no-store" }).end();
    void options.dispatch(interaction).catch((error) => {
      console.error("HTTP Interaction 執行失敗", error instanceof Error ? error.name : "UnknownError");
    });
  };
}

function singleHeader(request: IncomingMessage, name: string): string | null {
  const value = request.headers[name];
  return typeof value === "string" ? value : null;
}
