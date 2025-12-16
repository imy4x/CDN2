# Human CDN - شبكة الملفات البشرية

P2P file sharing via WebRTC with QR code connection.

## Deploy to Render

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy)

### Manual Deployment:

1. Push this folder to a GitHub repository
2. Go to [render.com](https://render.com) and sign up (free)
3. Click "New" → "Web Service"
4. Connect your GitHub repository
5. Configure:
   - **Name**: human-cdn
   - **Runtime**: Node
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
6. Click "Create Web Service"

## Local Development

```bash
npm install
npm start
```

Open http://localhost:3000
