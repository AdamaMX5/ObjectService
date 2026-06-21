require("dotenv").config();
const http = require('http');
const mongoose = require('mongoose');
const express = require('express');
const helmet = require('helmet');
const morgan = require('morgan');
const { connectDatabase } = require('./config/database');
const { fetchJwtPublicKey } = require('./middleware/auth');
const objectRoutes = require('./routes/objects');
const adminRoutes = require('./routes/admin');
const { setupGraphQL } = require('./graphql');
const errorHandler = require('./middleware/errorHandler');
const { startCacheInvalidation, stopCacheInvalidation } = require('./services/classService');

async function startApp() {
  const app = express();
  const httpServer = http.createServer(app);

  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
  app.use(express.json({ limit: '10mb' }));

  await connectDatabase();
  await fetchJwtPublicKey();

  // Start cross-instance class-ACL cache invalidation (no-op fallback to TTL on
  // standalone MongoDB). Must run after the DB connection is established.
  startCacheInvalidation();

  app.get('/', (req, res) => {
    res.json({ message: "Hello World! I'm the ObjectService." });
  });

  app.get('/health', (req, res) => {
    res.json({ status: 'ok', service: 'ObjectService', timestamp: new Date().toISOString() });
  });

  app.use('/objects', objectRoutes);
  app.use('/admin', adminRoutes);

  await setupGraphQL(app, httpServer);

  app.use(errorHandler);

  const PORT = process.env.PORT || 3000;
  await new Promise((resolve) => httpServer.listen({ port: PORT }, resolve));
  console.log(`ObjectService running on port ${PORT}`);
  console.log(`GraphQL endpoint: http://localhost:${PORT}/graphql`);

  // Graceful shutdown: close the change stream, HTTP server and DB connection so
  // restarts/redeploys don't leak the Mongo cursor or open sockets.
  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down ObjectService...`);
    await stopCacheInvalidation();
    await new Promise((resolve) => httpServer.close(resolve));
    await mongoose.disconnect().catch(() => {});
    process.exit(0);
  }
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));

  return { app, httpServer, shutdown };
}

module.exports = { startApp };
