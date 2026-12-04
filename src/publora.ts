import { VERSION } from "./version.ts";

export type Mode = "draft" | "schedule" | "publish";

export interface PostRequest {
  apiUrl: string;
  apiKey: string;
  idempotencyKey: string;
  content: string;
  platforms: string[];
  mode: Mode;
  scheduledTime?: string;
}

export type PostResult =
  | { status: "created"; postGroupId: string | null; scheduledTime: string | null; warnings: string[] }
  | { status: "duplicate" };

export class PubloraError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const RETRY_DELAYS_MS = [2_000, 5_000, 10_000];

export function buildBody(request: PostRequest): Record<string, unknown> {
  const body: Record<string, unknown> = { content: request.content, platforms: request.platforms };
  if (request.mode === "publish") body.publishNow = true;
  if (request.mode === "schedule") body.scheduledTime = request.scheduledTime;
  return body;
}

export async function createPost(
  request: PostRequest,
  fetchImpl: typeof fetch = fetch,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<PostResult> {
  const body = JSON.stringify(buildBody(request));

  for (let attempt = 0; ; attempt++) {
    let response: Response | null = null;
    let failure: unknown;
    try {
      response = await fetchImpl(`${request.apiUrl}/api/v1/create-post`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": `publora-action/${VERSION}`,
          "x-publora-key": request.apiKey,
          "Idempotency-Key": request.idempotencyKey,
        },
        body,
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      failure = err;
    }

    const retryable = !response || response.status === 409 || response.status === 429 || response.status >= 500;
    const delay = RETRY_DELAYS_MS[attempt];
    if (retryable && delay !== undefined) {
      await sleep(delay);
      continue;
    }
    if (!response) throw new PubloraError(`Publora API is unreachable: ${String(failure)}`, 0);

    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (response.ok) {
      return {
        status: "created",
        postGroupId: typeof payload.postGroupId === "string" ? payload.postGroupId : null,
        scheduledTime: typeof payload.scheduledTime === "string" ? payload.scheduledTime : null,
        warnings: Array.isArray(payload.warnings)
          ? payload.warnings.map((w) => String((w as { message?: unknown }).message ?? w))
          : [],
      };
    }

    const code = typeof payload.code === "string" ? payload.code : undefined;
    if (response.status === 422 && code === "IDEMPOTENCY_KEY_CONFLICT") return { status: "duplicate" };

    const message = typeof payload.error === "string" ? payload.error : response.statusText;
    throw new PubloraError(
      `Publora API ${response.status}${code ? ` ${code}` : ""}: ${message}`,
      response.status,
      code,
    );
  }
}
