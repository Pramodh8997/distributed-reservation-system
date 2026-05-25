import redis from "./redis";

export interface CachedResponse {
  status: number;
  body: any;
}

export async function getCachedResponse(key: string): Promise<CachedResponse | null> {
  if (!key) return null;
  const cached = await redis.get(`idempotency:${key}`);
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch {
      return null;
    }
  }
  return null;
}

export async function setCachedResponse(
  key: string,
  response: CachedResponse,
  ttlSeconds = 86400
): Promise<void> {
  if (!key) return;
  await redis.set(`idempotency:${key}`, JSON.stringify(response), "EX", ttlSeconds);
}
