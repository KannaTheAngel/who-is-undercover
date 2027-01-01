import { networkInterfaces } from 'node:os'
import { resolve } from 'node:path'
import { createGameServer } from './server.ts'

function readIntegerEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]
  if (raw === undefined || raw.trim() === '') return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`环境变量 ${name} 必须是 ${min}–${max} 的整数，收到的是 ${raw}`)
  }
  return value
}

const port = readIntegerEnv('PORT', 8787, 0, 65535)
const host = process.env.HOST?.trim() || '0.0.0.0'
const distDir = process.env.DIST_DIR
  ? resolve(process.env.DIST_DIR)
  : resolve(process.cwd(), 'dist')

const server = createGameServer({
  distDir,
  heartbeatIntervalMs: readIntegerEnv('HEARTBEAT_MS', 30_000, 0, 60 * 60 * 1000),
  sweepIntervalMs: readIntegerEnv('SWEEP_MS', 60_000, 0, 60 * 60 * 1000),
  emptyRoomTtlMs: readIntegerEnv('EMPTY_ROOM_TTL_MS', 10 * 60 * 1000, 0, 24 * 60 * 60 * 1000),
})

const address = await server.listen(port, host)

console.log('谁是卧底服务已启动')
console.log(`本机访问：http://localhost:${address.port}`)
if (host === '0.0.0.0' || host === '::') {
  const lanAddresses = Object.values(networkInterfaces())
    .flat()
    .filter(
      (entry): entry is NonNullable<typeof entry> =>
        entry !== undefined && entry.family === 'IPv4' && !entry.internal,
    )
    .map((entry) => entry.address)
  if (lanAddresses.length > 0) {
    console.log('局域网访问（手机和电脑连同一个 Wi-Fi 时使用）：')
    for (const lanAddress of lanAddresses) {
      console.log(`  http://${lanAddress}:${address.port}`)
    }
  }
}
console.log(`静态文件目录：${distDir}`)
console.log('按 Ctrl+C 停止服务')

let closing = false
async function shutdown(): Promise<void> {
  if (closing) return
  closing = true
  try {
    await server.close()
  } finally {
    process.exit(0)
  }
}

process.on('SIGINT', () => {
  void shutdown()
})
process.on('SIGTERM', () => {
  void shutdown()
})
