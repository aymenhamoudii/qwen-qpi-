/**
 * 将 data/data.json 中的账户数据迁移到 Redis（Upstash 等）
 * 用法:
 *   REDIS_URL=rediss://... node scripts/migrate-file-to-redis.js [data.json路径]
 *
 * 账户写入 Hash 键 user:<email>，字段与 src/utils/redis.js 读取一致:
 *   password, token, expires, proxy, stats(JSON), statsHistory(JSON)
 * 设置写入 qwen2api:settings 的 json 字段。
 * 幂等：对已存在的键做全字段覆盖，可重复执行。
 */
const path = require('path')
const fs = require('fs')
const Redis = require('ioredis')

const REDIS_URL = process.env.REDIS_URL
if (!REDIS_URL) {
  console.error('缺少 REDIS_URL 环境变量，例如 rediss://default:TOKEN@host:6379')
  process.exit(1)
}

const dataFilePath = process.argv[2] || path.join(__dirname, '../data/data.json')

const isTLS = REDIS_URL.startsWith('rediss://') || REDIS_URL.includes('--tls')

async function main() {
  if (!fs.existsSync(dataFilePath)) {
    console.error(`数据文件不存在: ${dataFilePath}`)
    process.exit(1)
  }

  const raw = fs.readFileSync(dataFilePath, 'utf-8')
  let data
  try {
    data = JSON.parse(raw)
  } catch (err) {
    console.error(`数据文件解析失败: ${err.message}`)
    process.exit(1)
  }

  const client = new Redis(REDIS_URL, {
    connectTimeout: 15000,
    commandTimeout: 15000,
    ...(isTLS ? { tls: { rejectUnauthorized: true } } : {})
  })

  client.on('error', (err) => {
    console.error('Redis 连接错误:', err.message)
  })

  try {
    const pong = await client.ping()
    console.log(`Redis PING: ${pong}`)

    const accounts = Array.isArray(data.accounts) ? data.accounts : []
    let migrated = 0
    for (const account of accounts) {
      if (!account || !account.email) {
        console.warn('跳过空账户条目:', JSON.stringify(account))
        continue
      }

      const payload = {}
      if (account.password !== undefined) payload.password = account.password || ''
      if (account.token !== undefined) payload.token = account.token || ''
      if (account.expires !== undefined) payload.expires = account.expires || ''
      if (account.proxy !== undefined) payload.proxy = account.proxy || ''
      if (account.stats !== undefined) payload.stats = JSON.stringify(account.stats)
      if (account.statsHistory !== undefined) payload.statsHistory = JSON.stringify(account.statsHistory)

      await client.hset(`user:${account.email}`, payload)
      migrated++
    }

    if (data.settings && typeof data.settings === 'object') {
      await client.hset('qwen2api:settings', { json: JSON.stringify(data.settings) })
      console.log('已迁移 settings -> qwen2api:settings')
    }

    console.log(`迁移完成: ${migrated}/${accounts.length} 个账户`)
  } finally {
    client.disconnect()
  }
}

main().catch((err) => {
  console.error('迁移失败:', err.message)
  process.exit(1)
})