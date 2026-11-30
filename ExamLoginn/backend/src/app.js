const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const fs = require('fs');
const path = require('path');

const routes = require('./routes');
const normalizeQuery = require('./middleware/normalizeQuery');
const { notFound, errorHandler } = require('./middleware/errorHandler');

const app = express();

app.set('trust proxy', 1);

app.use(helmet({
  frameguard: false,
  
  contentSecurityPolicy: { directives: { 'frame-ancestors': null, 'upgrade-insecure-requests': null } },
  hsts: false
}));
app.use(
  cors({
    origin: (process.env.CLIENT_ORIGIN || 'http://localhost:3000').split(',').map((o) => o.trim()),
    credentials: true
  })
);
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

if (process.env.NODE_ENV !== 'test') {
  app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
}

app.use(
  '/api/auth/login',
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Too many sign-in attempts. Try again in a few minutes.' }
  })
);

app.get('/api/health', (req, res) => {
  res.json({ success: true, service: 'SmartLab Guardian API', time: new Date().toISOString() });
});

app.use('/api', normalizeQuery, routes);

const frontendBuild = path.resolve(__dirname, '../../frontend/dist');
if (fs.existsSync(path.join(frontendBuild, 'index.html'))) {
  app.use(express.static(frontendBuild));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    return res.sendFile(path.join(frontendBuild, 'index.html'));
  });
}

app.use(notFound);
app.use(errorHandler);

module.exports = app;
