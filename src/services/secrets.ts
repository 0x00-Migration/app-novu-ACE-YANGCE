import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getAppDataDir } from './redis.ts';

export interface NovuSecrets {
  JWT_SECRET: string;
  STORE_ENCRYPTION_KEY: string;
  NOVU_SECRET_KEY: string;
  createdAt: string;
}

export function getSecretsFilePath(appDataDir?: string): string {
  return path.join(getAppDataDir(appDataDir), 'secrets.json');
}

function isValidSecrets(obj: unknown): obj is NovuSecrets {
  if (!obj || typeof obj !== 'object') return false;
  const s = obj as Record<string, unknown>;
  return (
    typeof s.JWT_SECRET === 'string' &&
    s.JWT_SECRET.length >= 32 &&
    typeof s.STORE_ENCRYPTION_KEY === 'string' &&
    s.STORE_ENCRYPTION_KEY.length === 32 &&
    typeof s.NOVU_SECRET_KEY === 'string' &&
    s.NOVU_SECRET_KEY.length >= 32
  );
}

export function loadOrCreateSecrets(appDataDir?: string): NovuSecrets {
  const filePath = getSecretsFilePath(appDataDir);
  if (fs.existsSync(filePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (isValidSecrets(parsed)) {
        return parsed;
      }
    } catch {
      // Regenerate below if corrupted
    }
  }

  const secrets: NovuSecrets = {
    JWT_SECRET: crypto.randomBytes(32).toString('hex'),
    STORE_ENCRYPTION_KEY: crypto.randomBytes(16).toString('hex'), // strictly 32 chars
    NOVU_SECRET_KEY: crypto.randomBytes(32).toString('hex'),
    createdAt: new Date().toISOString(),
  };

  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(secrets, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  return secrets;
}
