import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { StructuredLoggerService } from './common';
import { WorkerModule } from './worker.module';

async function bootstrap(): Promise<void> {
  const structuredLogger = new StructuredLoggerService({ service: 'worker' });
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    bufferLogs: true,
  });
  app.useLogger(structuredLogger);
  const logger = new Logger('BackendWorker');
  logger.log('Worker started');

  // giữ worker chạy liên tục
  await new Promise<void>((resolve) => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
  logger.log('Worker stopped');
  await app.close();
}

bootstrap().catch((error) => {
  console.error('Error starting worker:', error);
  process.exit(1);
});
