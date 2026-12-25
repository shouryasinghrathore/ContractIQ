import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { AppModule } from './app.module';
import { booleanSetting, integerSetting } from './config/runtime-config';

async function bootstrap() {
  if (existsSync('.env')) {
    loadEnvFile();
  }
  const port = integerSetting('PORT', 3000, 1, 65535);
  const enableSwagger = booleanSetting(
    'SWAGGER_ENABLED',
    process.env.NODE_ENV !== 'production',
  );
  const proxy = process.env.TRUST_PROXY;
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    abortOnError: false,
  });
  try {
    if (proxy) app.set('trust proxy', proxy);
    app.disable('x-powered-by');
    app.enableShutdownHooks();
    if (enableSwagger) {
      const config = new DocumentBuilder()
        .setTitle('ContractIQ API')
        .setDescription(
          'Evidence-based contract ingestion, retrieval, and answers',
        )
        .setVersion('1.0')
        .addBearerAuth()
        .build();
      SwaggerModule.setup(
        'docs',
        app,
        SwaggerModule.createDocument(app, config),
      );
    }
    await app.listen(port, process.env.HOST?.trim() || '0.0.0.0');
  } catch (error) {
    await app.close();
    throw error;
  }
}
void bootstrap().catch(() => {
  console.error(
    'ContractIQ could not start. Check application configuration and database connectivity.',
  );
  // A failed module factory can leave another provider connected before Nest returns an app.
  process.exit(1);
});
