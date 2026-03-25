-- Sliding Window Log Algorithm
-- Tracks exact timestamps of requests in a sorted set
--
-- KEYS[1]  = rate:sw:{identifier}
-- ARGV[1]  = window_ms (e.g. 60000 for 1 minute)
-- ARGV[2]  = max_requests
-- ARGV[3]  = current_time_ms
-- ARGV[4]  = unique_request_id
--
-- Returns: { allowed(0/1), remaining, retry_after_ms, limit }

local key     = KEYS[1]
local window  = tonumber(ARGV[1])
local limit   = tonumber(ARGV[2])
local now     = tonumber(ARGV[3])
local req_id  = ARGV[4]
local cutoff  = now - window

-- Remove expired entries outside the sliding window
redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff)

local count = redis.call('ZCARD', key)

local allowed = 0
local remaining = 0
local retry_after_ms = 0

if count < limit then
  -- Add this request to the window
  redis.call('ZADD', key, now, req_id)
  redis.call('PEXPIRE', key, window + 1000) -- TTL slightly longer than window
  allowed   = 1
  remaining = limit - count - 1
else
  -- Find when the oldest request will expire (freeing a slot)
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  if oldest and oldest[2] then
    retry_after_ms = math.max(0, math.ceil(tonumber(oldest[2]) + window - now))
  else
    retry_after_ms = window
  end
  remaining = 0
end

return { allowed, remaining, retry_after_ms, limit }
