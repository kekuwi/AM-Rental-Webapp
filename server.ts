import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApiApp } from './src/server/app.ts';
import { getStorageStatus } from './src/server/config.ts';
import {
  normalizeMidtransServerKey,
  resolveMidtransGatewayMode,
} from './src/utils/midtrans.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;

async function startServer(): Promise<void> {
  const app = createApiApp();
  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: { server: httpServer },
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    const { mode } = resolveMidtransGatewayMode(
      normalizeMidtransServerKey(process.env.MIDTRANS_SERVER_KEY),
      process.env.MIDTRANS_IS_PRODUCTION,
    );
    const storage = getStorageStatus();
    console.log(
      `AM Rental server listening on http://0.0.0.0:${PORT} (midtrans=${mode}, db=${storage.databaseConfigured ? storage.databaseProvider : 'local-fallback'}, blob=${storage.blobProvider})`,
    );
  });
}

void startServer();
