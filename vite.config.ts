import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import { handleVerificationApi } from './src/lib/verification-api.js'

const MAX_API_BODY_BYTES = 16 * 1024

function localVerificationApi(apiKey: string | undefined): Plugin {
  return {
    name: 'local-verification-api',
    configureServer(server) {
      server.middlewares.use('/api/verify', (request, response, next) => {
        void (async () => {
          response.setHeader('Cache-Control', 'no-store')
          response.setHeader('X-Content-Type-Options', 'nosniff')

          const chunks: Buffer[] = []
          let bodyBytes = 0
          let bodyTooLarge = false

          if (request.method === 'POST') {
            for await (const chunk of request) {
              const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
              bodyBytes += buffer.length
              if (bodyBytes > MAX_API_BODY_BYTES) {
                bodyTooLarge = true
                chunks.length = 0
              } else if (!bodyTooLarge) {
                chunks.push(buffer)
              }
            }
          }

          if (bodyTooLarge) {
            response.statusCode = 413
            response.setHeader('Content-Type', 'application/json')
            response.end(JSON.stringify({ error: 'Request body is too large.' }))
            return
          }

          const body =
            request.method === 'POST'
              ? Buffer.concat(chunks).toString('utf8')
              : undefined
          const result = await handleVerificationApi(
            request.method,
            body,
            apiKey,
          )

          response.statusCode = result.statusCode
          response.setHeader('Content-Type', 'application/json')
          if (result.allow) response.setHeader('Allow', result.allow)
          response.end(JSON.stringify(result.body))
        })().catch(next)
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [
      react(),
      localVerificationApi(
        process.env.FILESURE_TEST_API_KEY ?? env.FILESURE_TEST_API_KEY,
      ),
    ],
  }
})
