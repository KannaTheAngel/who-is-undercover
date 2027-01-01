import test from 'node:test'
import assert from 'node:assert/strict'
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import WebSocket from 'ws'
import { createGameServer } from '../server.ts'
import { startTestServer } from './testClient.ts'

interface RawResponse {
  readonly status: number
  readonly headers: IncomingHttpHeaders
  readonly body: string
}

function rawRequest(baseUrl: string, path: string, method = 'GET'): Promise<RawResponse> {
  const url = new URL(baseUrl)
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { hostname: url.hostname, port: Number(url.port), path, method },
      (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          body += chunk
        })
        res.on('end', () => {
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body })
        })
      },
    )
    req.on('error', reject)
    req.end()
  })
}

test('GET /api/health 返回服务状态，HEAD 不返回正文，其他方法 405', async () => {
  const testServer = await startTestServer()
  try {
    const response = await fetch(`${testServer.baseUrl}/api/health`)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type') ?? '', /application\/json/)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await response.json(), { ok: true, rooms: 0, players: 0 })

    const head = await rawRequest(testServer.baseUrl, '/api/health', 'HEAD')
    assert.equal(head.status, 200)
    assert.equal(head.body, '')
    assert.ok(Number(head.headers['content-length']) > 0)

    const post = await rawRequest(testServer.baseUrl, '/api/health', 'POST')
    assert.equal(post.status, 405)
    assert.equal(post.headers.allow, 'GET, HEAD')
  } finally {
    await testServer.cleanup()
  }
})

test('静态资源：首页、图标、带哈希的资源都返回正确的类型与缓存头', async () => {
  const testServer = await startTestServer()
  try {
    const home = await fetch(`${testServer.baseUrl}/`)
    assert.equal(home.status, 200)
    assert.match(home.headers.get('content-type') ?? '', /text\/html/)
    assert.equal(home.headers.get('cache-control'), 'no-cache')
    assert.equal(home.headers.get('x-content-type-options'), 'nosniff')
    assert.match(await home.text(), /谁是卧底测试页/)

    const icon = await fetch(`${testServer.baseUrl}/favicon.svg`)
    assert.equal(icon.status, 200)
    assert.equal(icon.headers.get('content-type'), 'image/svg+xml')

    const asset = await fetch(`${testServer.baseUrl}/assets/app-abc123.js`)
    assert.equal(asset.status, 200)
    assert.match(asset.headers.get('content-type') ?? '', /text\/javascript/)
    assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable')
    assert.match(await asset.text(), /console\.log/)

    const head = await rawRequest(testServer.baseUrl, '/assets/app-abc123.js', 'HEAD')
    assert.equal(head.status, 200)
    assert.equal(head.body, '')
    assert.equal(head.headers['content-length'], String('console.log("ok")\n'.length))
  } finally {
    await testServer.cleanup()
  }
})

test('页面路径回退到 index.html，缺失的带扩展名资源返回 404', async () => {
  const testServer = await startTestServer()
  try {
    const fallback = await fetch(`${testServer.baseUrl}/room/ABCDEF`)
    assert.equal(fallback.status, 200)
    assert.match(fallback.headers.get('content-type') ?? '', /text\/html/)
    assert.match(await fallback.text(), /谁是卧底测试页/)

    const missingAsset = await fetch(`${testServer.baseUrl}/assets/missing.js`)
    assert.equal(missingAsset.status, 404)
    assert.equal(await missingAsset.text(), 'Not Found')

    const unknownApi = await fetch(`${testServer.baseUrl}/api/unknown`)
    assert.equal(unknownApi.status, 404)
    assert.deepEqual(await unknownApi.json(), { error: 'NOT_FOUND' })

    const postHome = await rawRequest(testServer.baseUrl, '/', 'POST')
    assert.equal(postHome.status, 405)
    assert.equal(postHome.headers.allow, 'GET, HEAD')
  } finally {
    await testServer.cleanup()
  }
})

test('路径穿越无法读取静态目录之外的文件', async () => {
  const testServer = await startTestServer()
  try {
    const attempts = [
      '/%2e%2e/secret.txt',
      '/%2e%2e%2fsecret.txt',
      '/%2e%2e%5csecret.txt',
      '/assets/%2e%2e/%2e%2e/secret.txt',
      '/%2e%2e/%2e%2e/%2e%2e/secret.txt',
    ]
    for (const path of attempts) {
      const response = await rawRequest(testServer.baseUrl, path)
      assert.equal(response.status, 404, `${path} 应返回 404，实际 ${response.status}`)
      assert.equal(response.body.includes('TOP_SECRET_OUTSIDE_DIST'), false)
    }

    const malformed = await rawRequest(testServer.baseUrl, '/%E0%A4%A')
    assert.equal(malformed.status, 400)
  } finally {
    await testServer.cleanup()
  }
})

test('前端还没有构建（dist 不存在）时，页面请求返回 503 提示，健康检查仍可用', async () => {
  const missingDir = join(tmpdir(), `wiu-missing-dist-${process.pid}-${Date.now()}`)
  const server = createGameServer({ distDir: missingDir, heartbeatIntervalMs: 0, sweepIntervalMs: 0 })
  const address = await server.listen(0, '127.0.0.1')
  const baseUrl = `http://127.0.0.1:${address.port}`
  try {
    const home = await fetch(`${baseUrl}/`)
    assert.equal(home.status, 503)
    assert.match(await home.text(), /npm run build/)

    const health = await fetch(`${baseUrl}/api/health`)
    assert.equal(health.status, 200)

    const asset = await fetch(`${baseUrl}/assets/app.js`)
    assert.equal(asset.status, 404)
  } finally {
    await server.close()
  }
})

test('非 /ws 路径的 WebSocket 升级请求会被拒绝', async () => {
  const testServer = await startTestServer()
  try {
    const wrongUrl = `${testServer.wsUrl.replace('/ws', '/not-ws')}`
    const error = await new Promise<Error>((resolve) => {
      const socket = new WebSocket(wrongUrl)
      socket.on('unexpected-response', (_request, response) => {
        resolve(new Error(`unexpected-response:${response.statusCode}`))
        socket.terminate()
      })
      socket.on('error', (err) => resolve(err))
    })
    assert.match(error.message, /404|Unexpected server response/)
  } finally {
    await testServer.cleanup()
  }
})
