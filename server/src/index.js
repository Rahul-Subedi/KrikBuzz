import 'dotenv/config';
import http from 'http';
import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import { connectDB } from './config/db.js';
import authRoutes from './routes/auth.js';
import matchRoutes from './routes/matches.js';
import User from './models/User.js';
import { attachWebSocketHub } from './services/wsHub.js';
import { startDemoLoop } from './services/simulator.js';

const app = express();
app.use(cors());
app.use(express.json());

// Required contract health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.use('/api/auth', authRoutes);
app.use('/api/matches', matchRoutes);

async function seedAdmin() {
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) return;

  const exists = await User.findOne({ email: email.toLowerCase() });
  if (!exists) {
    const passwordHash = await bcrypt.hash(password, 10);
    await User.create({ name: 'Admin', email, passwordHash, role: 'admin' });
    console.log(`Seeded admin user: ${email}`);
  }
}

const PORT = process.env.PORT || 5001;
const server = http.createServer(app);
attachWebSocketHub(server);

connectDB().then(async () => {
  await seedAdmin();
  startDemoLoop(3000);
  server.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
});
