const mongoose = require('mongoose');

async function connectDB() {
  const uri = process.env.MONGO_URI;

  if (!uri) {
    throw new Error('MONGO_URI is not set. Copy backend/.env.example to backend/.env first.');
  }

  if (/[<>]/.test(uri)) {
    throw new Error(
      'MONGO_URI still contains placeholder text such as <user>, <password> or <cluster>. ' +
        'Paste your real connection string from MongoDB Atlas (Connect > Drivers) into backend/.env, ' +
        'without the angle brackets. Or use a local database: mongodb://127.0.0.1:27017/smartLabGuardian'
    );
  }

  mongoose.set('strictQuery', true);

  const conn = await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 15000
  });

  console.log(`MongoDB connected: ${conn.connection.host}/${conn.connection.name}`);
  return conn;
}

module.exports = connectDB;

