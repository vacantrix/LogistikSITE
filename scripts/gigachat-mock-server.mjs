#!/usr/bin/env node
/**
 * Тестовый сервер GigaChat — ТОЛЬКО для стенда в песочнице.
 *
 * ЗАЧЕМ: egress-прокси песочницы не пропускает хост API настоящего GigaChat
 * (gigachat.devices.sberbank.ru — стабильный 502 на любом запросе; ngw и
 * api.ati.su при этом доступны). Чтобы ИИ-помощник на песочном стенде
 * отвечал, start-sandbox.sh направляет платформу сюда (GIGACHAT_BASE_URL)
 * и поднимает этот сервер сам. Ответы модели честно помечены «Тестовый
 * сервер GigaChat (песочница)» — их невозможно перепутать с настоящими.
 *
 * На НАСТОЯЩЕМ стене GIGACHAT_BASE_URL не задаётся — платформа ходит в
 * настоящий GigaChat, этот сервер там НЕ нужен и НЕ запускается.
 *
 * Повторяет два метода официального API, которых касается платформа:
 *   GET  /api/v1/models           — проверка ключа при «Подтвердить»
 *   POST /api/v1/chat/completions — ответ модели (обычный JSON и SSE-поток)
 *
 * Запуск: node scripts/gigachat-mock-server.mjs
 *   MOCK_PORT (9444), MOCK_CERT/MOCK_KEY — TLS-сертификат (start-sandbox.sh
 *   генерирует самоподписанный в .sandbox-run/gigachat-mock/; клиент
 *   платформы принимает его: rejectUnauthorized:false, как в клиенте GigaChat).
 */
import https from 'node:https'
import fs from 'node:fs'

const PORT = Number(process.env.MOCK_PORT ?? 9444)
const CERT = process.env.MOCK_CERT ?? '.sandbox-run/gigachat-mock/cert.pem'
const KEY = process.env.MOCK_KEY ?? '.sandbox-run/gigachat-mock/key.pem'
const ANSWER = 'Тестовый сервер GigaChat (песочница): нейросеть подключена и отвечает. Ключ принят, движок работает. На настоящем стене этот же вопрос уйдёт в настоящий GigaChat.'

const server = https.createServer(
  { cert: fs.readFileSync(CERT), key: fs.readFileSync(KEY) },
  (req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8')
      const auth = req.headers.authorization ?? '—'
      const masked = auth.length > 20 ? auth.slice(0, 14) + '…' : auth
      console.log(`[${new Date().toISOString()}] ${req.method} ${req.url} · auth ${masked} · ${body.length} байт`)

      if (req.url === '/api/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          object: 'list',
          data: [{ id: 'GigaChat-2-Max' }, { id: 'GigaChat-2-Pro' }, { id: 'GigaChat-2-Lite' }],
        }))
        return
      }
      if (req.url === '/api/v1/chat/completions' && req.method === 'POST') {
        let payload = {}
        try { payload = JSON.parse(body) } catch { /* пустое тело — ответим обычным */ }
        const model = typeof payload.model === 'string' ? payload.model : 'GigaChat-2-Max'
        if (payload.stream === true) {
          res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
          const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`)
          send({ model, choices: [{ delta: { content: ANSWER.slice(0, 24) } }] })
          send({ model, choices: [{ delta: { content: ANSWER.slice(24) } }] })
          res.write('data: [DONE]\n\n')
          res.end()
          return
        }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model,
          choices: [{ index: 0, message: { role: 'assistant', content: ANSWER }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
        }))
        return
      }
      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: `Тестовый сервер GigaChat: ${req.method} ${req.url} не поддерживается` } }))
    })
  },
)

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Тестовый сервер GigaChat (песочница) слушает https://127.0.0.1:${PORT}/api/v1`)
})
