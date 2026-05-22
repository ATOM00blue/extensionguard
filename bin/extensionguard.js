#!/usr/bin/env node
require('../dist/cli.js').run().catch((err) => {
  console.error(err);
  process.exit(2);
});
