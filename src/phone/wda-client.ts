import { setTimeout as sleep } from "node:timers/promises";
import { MjpegRecorder } from "./mjpeg-recorder.js";

export type Target = string | { predicate: string } | { chain: string } | { labelContains: string };
export type PhoneOptions = { bundleId: string; wda?: string; mjpeg?: string };
type ElementRef = { ELEMENT?: string; "element-6066-11e4-a52e-4f735466cecf"?: string };
const quote = (s: string) => "'" + s.replaceAll("\\", "\\\\").replaceAll("'", "\\'") + "'";
function locator(target: Target) {
  if (typeof target === "object" && "chain" in target) return { using: "class chain", value: target.chain };
  const value =
    typeof target === "string"
      ? "name == " + quote(target) + " OR label == " + quote(target)
      : "predicate" in target
        ? target.predicate
        : "label CONTAINS " + quote(target.labelContains);
  return { using: "predicate string", value };
}

class WdaError extends Error {}
export class WdaClient {
  private id = "";
  private connecting?: Promise<void> | undefined;
  private timer?: NodeJS.Timeout;
  private snapshot?: { at: number; nodes: Record<string, string>[] } | undefined;
  readonly recorder: MjpegRecorder;
  constructor(private options: PhoneOptions) {
    if (!options.bundleId) throw Error("Expected bundleId");
    this.recorder = new MjpegRecorder(options.mjpeg ?? "http://127.0.0.1:9100", async () =>
      Buffer.from(await this.read("/screenshot"), "base64"),
    );
  }

  private async request(
    path: string,
    body?: unknown,
    method = body === undefined ? "GET" : "POST",
    timeout = 8000,
  ) {
    const response = await fetch((this.options.wda ?? "http://127.0.0.1:18100") + path, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(timeout),
      ...(body === undefined
        ? {}
        : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
    const data = (await response.json()) as { value: any; sessionId?: string };
    if (!response.ok || data.value?.error) throw new WdaError(data.value?.error ?? String(response.status));
    return data;
  }

  private async connect() {
    // Attach to the foreground app without launching or terminating it.
    const result = await this.request("/session", {
      capabilities: { alwaysMatch: { shouldTerminateApp: false } },
    });
    this.id = result.sessionId ?? result.value?.sessionId;
    if (!this.id) throw Error("Missing WDA session");
    this.snapshot = undefined;
    await this.request("/session/" + this.id + "/appium/settings", {
      settings: {
        mjpegServerFramerate: 60,
        mjpegServerScreenshotQuality: 85,
        waitForIdleTimeout: 0,
      },
    });
  }

  private async read(path: string, body?: unknown) {
    for (let attempt = 0; ; attempt++) {
      if (this.connecting) await this.connecting;
      const session = this.id;
      try {
        return (await this.request("/session/" + session + path, body)).value;
      } catch (e) {
        if (
          attempt ||
          !(e instanceof TypeError || (e instanceof WdaError && e.message === "invalid session id"))
        )
          throw e;
        if (this.id === session)
          this.connecting ??= this.connect().finally(() => {
            this.connecting = undefined;
          });
        await this.connecting;
      }
    }
  }

  async guard() {
    if ((await this.read("/wda/activeAppInfo"))?.bundleId !== this.options.bundleId)
      throw Error("Target app is not foreground");
  }
  async start() {
    try {
      await this.connect();
      await this.guard();
      this.timer = setInterval(() => {
        void this.guard().catch(() => {});
      }, 15000);
      this.timer.unref();
      await this.recorder.start();
      return this;
    } catch (error) {
      await this.close();
      throw error;
    }
  }
  async close() {
    clearInterval(this.timer);
    await this.recorder.stop();
    if (this.id) await this.request("/session/" + this.id, undefined, "DELETE").catch(() => {});
    this.id = "";
  }

  private async find(target: Target): Promise<string | undefined> {
    try {
      const ref: ElementRef = await this.read("/element", locator(target));
      return ref["element-6066-11e4-a52e-4f735466cecf"] ?? ref.ELEMENT;
    } catch (error) {
      if (!(error instanceof WdaError && error.message === "no such element")) throw error;
    }
  }

  // Snapshot only on a miss. Resolve the match back to a live element, never cached coordinates.
  private async fallback(target: string) {
    if (!this.snapshot || performance.now() - this.snapshot.at > 750) {
      const tree = await this.read("/source?format=json");
      const nodes: Record<string, string>[] = [];
      function visit(n: any) {
        if (n) {
          nodes.push(n);
          n.children?.forEach(visit);
        }
      }
      visit(tree);
      this.snapshot = { at: performance.now(), nodes };
    }
    const matches = this.snapshot.nodes.filter((n) => n.identifier === target || n.value === target);
    if (matches.length === 1 && matches[0]?.name) return this.find(matches[0].name);
  }

  async waitFor(target: Target, timeoutMs = 5000) {
    await this.guard();
    const end = performance.now() + timeoutMs;
    do {
      const id =
        (await this.find(target)) ?? (typeof target === "string" ? await this.fallback(target) : undefined);
      if (id) return encodeURIComponent(id);
      await sleep(100);
    } while (performance.now() < end);
    throw Error("Target did not appear");
  }
  waitUntilSettled() {
    return this.recorder.settle();
  }

  private async act(path: string, body: unknown, expected?: Target) {
    await this.recorder.ready();
    await this.guard();
    this.snapshot = undefined;
    const start = performance.now();
    // Never replay mutations on a lost response.
    await this.request("/session/" + this.id + path, body);
    await this.guard();
    if (expected !== undefined) await this.waitFor(expected);
    await this.waitUntilSettled();
    const clip = await this.recorder.slice(start);
    await this.guard();
    if (expected !== undefined) await this.waitFor(expected, 0);
    return clip;
  }
  async tap(target: Target, expected?: Target) {
    return this.act("/element/" + (await this.waitFor(target)) + "/click", {}, expected);
  }
  navigate(target: Target, expected: Target) {
    return this.tap(target, expected);
  }
  async type(target: Target, text: string, expected?: Target) {
    return this.act("/element/" + (await this.waitFor(target)) + "/value", { value: [...text] }, expected);
  }
  async swipe(direction: "up" | "down" | "left" | "right", expected?: Target) {
    const { width, height } = await this.read("/window/size");
    const dx = direction === "left" ? -0.25 : direction === "right" ? 0.25 : 0;
    const dy = direction === "up" ? -0.25 : direction === "down" ? 0.25 : 0;
    return this.act(
      "/wda/dragfromtoforduration",
      {
        fromX: width * (0.5 - dx),
        fromY: height * (0.5 - dy),
        toX: width * (0.5 + dx),
        toY: height * (0.5 + dy),
        duration: 0.2,
      },
      expected,
    );
  }
  async background(ms: number) {
    if (!Number.isFinite(ms) || ms < 0) throw Error("Invalid duration");
    await this.guard();
    await this.recorder.stop();
    await this.request(
      "/session/" + this.id + "/wda/deactivateApp",
      { duration: ms / 1000 },
      "POST",
      Math.ceil(ms) + 8000,
    );
    await this.guard();
    await this.recorder.start();
  }
}
