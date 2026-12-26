import { DurableObject } from "cloudflare:workers";
import { MAX_TOUCHES, PATH, SEND_EVERY, TOUCH } from "../src/scripts/protocol";

interface Env {
  ASSETS: Fetcher;
  DISH: DurableObjectNamespace<Dish>;
}

/** Everyone hears everyone, so the traffic grows with the square of this. */
const MAX_VISITORS = 50;
const MAX_BYTES = MAX_TOUCHES * TOUCH * Float32Array.BYTES_PER_ELEMENT;
/** Messages per second from one visitor, with room for a few that got held up. */
const MAX_RATE = (1000 / SEND_EVERY) * 2;

export default {
  fetch(request, env) {
    const { pathname, origin } = new URL(request.url);
    if (pathname !== PATH) return env.ASSETS.fetch(request);
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket", { status: 426 });
    }
    // Other websites don't get to touch it
    if (request.headers.get("Origin") !== origin) return new Response(null, { status: 403 });
    return env.DISH.getByName("yanpla").fetch(request);
  },
} satisfies ExportedHandler<Env>;

/**
 * Passes what each visitor does on to all the others. It keeps nothing, and sleeps while nobody
 * moves: every visitor grows a mould of their own, and dropped food is gone within seconds anyway.
 */
export class Dish extends DurableObject<Env> {
  /** How many messages each visitor sent in the current second. Fine to lose in its sleep. */
  #sent = new WeakMap<WebSocket, { second: number; count: number }>();

  fetch() {
    if (this.ctx.getWebSockets().length >= MAX_VISITORS) {
      return new Response("The dish is full", { status: 503 });
    }
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(sender: WebSocket, message: string | ArrayBuffer) {
    if (typeof message === "string" || message.byteLength > MAX_BYTES) {
      sender.close(1008);
      return;
    }
    if (this.#hurries(sender)) return;
    for (const visitor of this.ctx.getWebSockets()) {
      if (visitor !== sender && visitor.readyState === WebSocket.OPEN) visitor.send(message);
    }
  }

  /** Without an answer, the visitor's side would keep waiting to close. */
  webSocketClose(visitor: WebSocket) {
    visitor.close();
  }

  #hurries(sender: WebSocket) {
    const second = Math.floor(Date.now() / 1000);
    const sent = this.#sent.get(sender);
    if (sent?.second !== second) {
      this.#sent.set(sender, { second, count: 1 });
      return false;
    }
    return ++sent.count > MAX_RATE;
  }
}
