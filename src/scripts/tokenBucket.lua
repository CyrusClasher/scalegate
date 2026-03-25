-- Token Bucket Algorithm
-- Atomically checks and updates token count
--
-- KEYS[1]  = rate:tb:{identifier}
-- ARGV[1]  = capacity (max tokens)
-- ARGV[2]  = refill_rate (tokens per second)
-- ARGV[3]  = current_time_ms
-- ARGV[4]  = cost (tokens to consume, usually 1)
--
-- Returns: { allowed(0/1), remaining, retry_after_ms }

local key      = KEYS[1]
local capacity = tonumber(ARGV[1])
local rate     = tonumber(ARGV[2])
local now      = tonumber(ARGV[3])
local cost     = tonumber(ARGV[4]) or 1

local data      = redis.call('HMGET', key, 'tokens', 'last_refill')
local tokens    = tonumber(data[1])
local last_fill = tonumber(data[2])

-- First request: start full
if not tokens or not last_fill then
  tokens    = capacity
  last_fill = now
end

-- Refill tokens earned since last request
local elapsed_sec = math.max(0, (now - last_fill) / 1000)
tokens = math.min(capacity, tokens + elapsed_sec * rate)

local allowed = 0
local retry_after_ms = 0
local remaining = 0

if tokens >= cost then
  tokens    = tokens - cost
  allowed   = 1
  remaining = math.floor(tokens)
  redis.call('HMSET', key, 'tokens', tokens, 'last_refill', now)
  redis.call('PEXPIRE', key, 3600000) -- 1 hour TTL
else
  remaining = 0
  -- Time until we have enough tokens
  local deficit = cost - tokens
  retry_after_ms = math.ceil(deficit / rate * 1000)
  -- Still update last_refill so next call calculates correctly
  redis.call('HSET', key, 'last_refill', now)
  redis.call('PEXPIRE', key, 3600000)
end

return { allowed, remaining, retry_after_ms, math.floor(capacity) }
