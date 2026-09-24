require('dotenv').config();

module.exports = {
  databaseUrl: process.env.DATABASE_URL,
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET,
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET,
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN,
  mlServiceBaseUrl: process.env.ML_SERVICE_BASE_URL,
  port: process.env.PORT || 4000,
  nodeEnv: process.env.NODE_ENV || 'development',
};
