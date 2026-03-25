const Redis = require("ioredis");
const fs = require("fs");
const path = require("path");

let client = null;
let isConnected = false;

function createRedisClient() {
  const redis = new Redis({
    host: process.env.REDIS_HOST || "localhost",
    port: parseInt(process.env.REDIS_PORT) || 6379,
    password: process.env.REDIS_PASSWORD || undefined,
    db: parseInt(process.env.REDIS_DB) || 0,
    retryStrategy(times) {
      const delay = Math.min(100 * 2 ** times, 3000);
      return delay;
    },
    reconnectOnError(err) {
      return err.message.includes("READONLY");
    },
    lazyConnect: false,
    enableReadyCheck: true,
    maxRetriesPerRequest: 3,
  });

  redis.on("connect", () => {
    isConnected = true;
    console.log("[Redis] Connected");
  });

  redis.on("ready", () => {
    console.log("[Redis] Ready to accept commands");
    loadLuaScripts(redis);
    seedDefaultConfig(redis);
  });

  redis.on("error", (err) => {
    isConnected = false;
    console.error("[Redis] Error:", err.message);
  });

  redis.on("close", () => {
    isConnected = false;
    console.warn("[Redis] Connection closed");
  });

  redis.on("reconnecting", (delay) => {
    console.log(`[Redis] Reconnecting in ${delay}ms...`);
  });

  return redis;
}

// Load Lua scripts as named commands on the Redis client
function loadLuaScripts(redis) {
  const scriptsDir = path.join(__dirname, "scripts");

  const tokenBucketScript = fs.readFileSync(
    path.join(scriptsDir, "tokenBucket.lua"),
    "utf8",
  );
  const slidingWindowScript = fs.readFileSync(
    path.join(scriptsDir, "slidingWindow.lua"),
    "utf8",
  );

  // Define as redis commands: name, numkeys, ...args, callback
  redis.defineCommand("tokenBucket", {
    numberOfKeys: 1,
    lua: tokenBucketScript,
  });

  redis.defineCommand("slidingWindow", {
    numberOfKeys: 1,
    lua: slidingWindowScript,
  });

  console.log("[Redis] Lua scripts loaded");
}

async function seedDefaultConfig(redis) {
  const existing = await redis.hget("config:tiers", "free");
  if (existing) return; // Already seeded

  await redis.hmset("config:tiers", {
    free: JSON.stringify({ rpm: 60, burst: 10, algo: "sliding_window" }),
    pro: JSON.stringify({ rpm: 600, burst: 100, algo: "token_bucket" }),
    enterprise: JSON.stringify({
      rpm: 6000,
      burst: 1000,
      algo: "token_bucket",
    }),
    anonymous: JSON.stringify({ rpm: 20, burst: 5, algo: "sliding_window" }),
  });

  console.log("[Redis] Default config seeded");
}

function getClient() {
  if (!client) {
    client = createRedisClient();
  }
  return client;
}

function isRedisConnected() {
  return isConnected && client && client.status === "ready";
}

module.exports = { getClient, isRedisConnected };
