/**
 * Atomically prune, count and admit a request in a Redis sorted set.
 * ARGV supplies now, window start, limit, unique member and TTL in seconds.
 * The result is [allowed, count, timestamp in ms]. When blocked, the oldest
 * entry determines Retry-After. A rejected request never extends the window.
 */
export const SLIDING_WINDOW_LUA = `
    redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ARGV[2])
    local count = redis.call('ZCARD', KEYS[1])
    if count >= tonumber(ARGV[3]) then
      local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
      local ref = oldest[2] or ARGV[1]
      return {0, count, ref}
    end
    redis.call('ZADD', KEYS[1], ARGV[1], ARGV[4])
    redis.call('EXPIRE', KEYS[1], tonumber(ARGV[5]))
    return {1, count + 1, ARGV[1]}
  `;
