import Redis from "ioredis";

const redisClientSingleton = () => {
  const url = process.env.REDIS_URL || "redis://localhost:6379";
  
  const client = new Redis(url, {
    maxRetriesPerRequest: null,
    family: 0,
    tls: url.startsWith("rediss://") ? { rejectUnauthorized: false } : undefined,
    reconnectOnError: (err) => {
      const targetError = "READONLY";
      if (err.message.slice(0, targetError.length) === targetError) {
        return true;
      }
      return false;
    },
  });

  client.on("error", (err) => {
    console.error("Redis Connection Error:", err);
  });

  client.on("connect", () => {
    if (process.env.NODE_ENV === "development") {
      console.log("Redis Client Connected Successfully.");
    }
  });

  return client;
};

declare global {
  var redisGlobal: undefined | ReturnType<typeof redisClientSingleton>;
}

export const redis = globalThis.redisGlobal ?? redisClientSingleton();

if (process.env.NODE_ENV !== "production") {
  globalThis.redisGlobal = redis;
}
export default redis;
