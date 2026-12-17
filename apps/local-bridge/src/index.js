import express from 'express'
import cors from 'cors'

const app = express()
const port = Number(process.env.LOCAL_BRIDGE_PORT || 8847)
const allowedOrigin = process.env.LOCAL_BRIDGE_ALLOWED_ORIGIN || 'http://localhost:5173'

app.use(cors({ origin: allowedOrigin }))
app.use(express.json())

app.get('/health', (_req, res) => {
  res.json({
    status: 'online',
    version: '0.1.0',
    printer: 'not_detected',
    drawer: 'not_detected',
    scale: 'not_detected',
  })
})

app.post('/equipment/test', (req, res) => {
  res.status(501).json({
    error: 'Equipamento não configurado',
    equipment: req.body?.equipment || null,
  })
})

app.listen(port, '127.0.0.1', () => {
  console.log(`Local Bridge em http://127.0.0.1:${port}`)
})
