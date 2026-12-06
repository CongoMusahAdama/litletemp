// Database connection: Neon (Postgres). Opened on the first request and reused
// by the server instance. (MongoDB is no longer used; it stays as a backup.)
const { connect } = require('./pg/client');

function connectDb() {
  if (!process.env.DATABASE_URL) return Promise.reject(new Error('DATABASE_URL is not set'));
  return connect();
}

module.exports = { connectDb };
