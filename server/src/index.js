import 'dotenv/config';
import http from 'http';
import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { env, validateEnv } from './config/env.js';
import { connectDB } from './config/db.js';
import { securityHeaders, notFoundHandler, errorHandler } from './middleware/errorHandler.js';
import authRoutes from './routes/auth.js';
import matchRoutes from './routes/matches.js';
import User from './models/User.js';
import { attachWebSocketHub } from './services/wsHub.js';
import { startDemoLoop, stopDemoLoop } from './services/simulator.js';

validateEnv();

const app = express();
app.use(securityHeaders);
app.use(
  cors({
    origin:
      env.CORS_ORIGIN === '*'
        ? true
        : env.CORS_ORIGIN.split(',').map((origin) => origin.trim()),
  })
);
app.use(express.json({ limit: '100kb' }));

// Required contract health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.use('/api/auth', authRoutes);
app.use('/api/matches', matchRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

async function seedAdmin() {
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) return;

  const exists = await User.findOne({ email: env.ADMIN_EMAIL.toLowerCase() });
  if (!exists) {
    const passwordHash = await bcrypt.hash(env.ADMIN_PASSWORD, 10);
    await User.create({
      name: 'Admin',
      email: env.ADMIN_EMAIL,
      passwordHash,
      role: 'admin',
    });
    console.log(`Seeded admin user: ${env.ADMIN_EMAIL}`);
  }
}

const server = http.createServer(app);
const wss = attachWebSocketHub(server);

function registerGracefulShutdown() {
  const shutdown = (signal) => {
    console.log(`${signal} received — shutting down gracefully...`);
    stopDemoLoop();
    for (const client of wss.clients) {
      client.close(1001, 'Server shutting down');
    }
    wss.close(() => {
      server.close(async () => {
        await mongoose.connection.close(false);
        process.exit(0);
      });
    });
    // Safety exit if connections hang
    setTimeout(() => process.exit(1), 8000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

connectDB().then(async () => {
  await seedAdmin();
  startDemoLoop(env.SIMULATOR_INTERVAL_MS);
  registerGracefulShutdown();
  server.listen(env.PORT, () =>
    console.log(`Server running on http://localhost:${env.PORT} (${env.NODE_ENV})`)
  );
});
