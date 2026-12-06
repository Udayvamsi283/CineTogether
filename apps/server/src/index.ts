import { createAppServer } from './app.js';
import { config } from './config/env.js';
import { logger } from './utils/logger.js';

const server = createAppServer(config);

server.httpServer.listen(config.PORT, config.HOST, () => {
  logger.info('CineTogether server listening', {
    host: config.HOST,
    port: config.PORT,
    nodeEnv: config.NODE_ENV,
  });
});

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('Graceful shutdown initiated', { signal });
  try {
    await server.close();
    logger.info('Server closed cleanly');
    process.exit(0);
  } catch (err) {
    logger.error('Error during shutdown', {
      error: err instanceof Error ? err.message : 'unknown',
    });
    process.exit(1);
  }
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
