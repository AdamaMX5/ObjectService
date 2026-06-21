require('dotenv').config();
const { startApp } = require('./src/app');

// Thin entry point — all logic lives in the modular src/ tree.
startApp().catch((err) => {
  console.error('Failed to start ObjectService:', err);
  process.exit(1);
});
