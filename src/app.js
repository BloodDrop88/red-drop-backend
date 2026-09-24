const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');

const authRoutes = require('./modules/auth/routes');
const userRoutes = require('./modules/users/routes');
const donorRoutes = require('./modules/donors/routes');
const organizationRoutes = require('./modules/organizations/routes');
const requestRoutes = require('./modules/requests/routes');
const donationRoutes = require('./modules/donations/routes');
const notificationRoutes = require('./modules/notifications/routes');
const telegramWebhookRoutes = require('./modules/notifications/telegramWebhookRoutes');
const adminRoutes = require('./modules/admin/routes');

const app = express();

app.use(helmet());
app.use(cors());
app.use(morgan('dev'));
app.use(express.json());

const v1 = express.Router();
v1.use('/auth', authRoutes);
v1.use('/users', userRoutes);
v1.use('/donor-profiles', donorRoutes);
v1.use('/organizations', organizationRoutes);
v1.use('/requests', requestRoutes);
v1.use('/donations', donationRoutes);
v1.use('/notifications', notificationRoutes);
v1.use('/telegram', telegramWebhookRoutes);
v1.use('/admin', adminRoutes);

app.use('/api/v1', v1);

app.get('/health', (req, res) => {
  res.json({ data: { status: 'ok' }, error: null });
});

app.use((req, res) => {
  res.status(404).json({ data: null, error: { message: 'Not found' } });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ data: null, error: { message: 'Internal server error' } });
});

module.exports = app;
