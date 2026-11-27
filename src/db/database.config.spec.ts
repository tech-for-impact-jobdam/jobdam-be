import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MIGRATION_NOT_CONFIGURED,
  readDatabaseConfig,
  readMigrationConfig,
  readSecretEnv,
} from './database.config.js';

describe('password files', () => {
  let dir: string;
  const secretFile = (name: string, content: string) => {
    const path = join(dir, name);
    writeFileSync(path, content);
    return path;
  };
  const missingFile = () => join(dir, 'missing');

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'jobdam-db-config-'));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  describe('readSecretEnv', () => {
    it('prefers <name>_FILE over <name>', () => {
      vi.stubEnv('DB_PASSWORD', 'from-env');
      vi.stubEnv('DB_PASSWORD_FILE', secretFile('pw', 'from-file'));
      expect(readSecretEnv('DB_PASSWORD')).toBe('from-file');
    });

    it.each([
      ['LF', 'secret\n'],
      ['CRLF', 'secret\r\n'],
      ['several', 'secret\n\n'],
    ])('removes trailing line breaks (%s)', (_, content) => {
      vi.stubEnv('DB_PASSWORD_FILE', secretFile('pw', content));
      expect(readSecretEnv('DB_PASSWORD')).toBe('secret');
    });

    it('keeps other whitespace inside the value', () => {
      vi.stubEnv('DB_PASSWORD_FILE', secretFile('pw', ' a b \n'));
      expect(readSecretEnv('DB_PASSWORD')).toBe(' a b ');
    });

    it('falls back to <name> when <name>_FILE is unset or empty', () => {
      vi.stubEnv('DB_PASSWORD', 'from-env');
      vi.stubEnv('DB_PASSWORD_FILE', '');
      expect(readSecretEnv('DB_PASSWORD')).toBe('from-env');
    });

    it('throws when the file cannot be read', () => {
      vi.stubEnv('DB_PASSWORD_FILE', missingFile());
      expect(() => readSecretEnv('DB_PASSWORD')).toThrow();
    });
  });

  describe('readDatabaseConfig', () => {
    const configure = () => {
      vi.stubEnv('DB_HOST', 'db');
      vi.stubEnv('DB_NAME', 'jobdam');
      vi.stubEnv('DB_USER', 'jobdam_app');
    };

    it('uses DB_PASSWORD_FILE', () => {
      configure();
      vi.stubEnv('DB_PASSWORD', 'from-env');
      vi.stubEnv('DB_PASSWORD_FILE', secretFile('app', 'app-secret\n'));
      expect(readDatabaseConfig()).toMatchObject({ password: 'app-secret' });
    });

    it('returns null instead of throwing when the file is missing', () => {
      configure();
      vi.stubEnv('DB_PASSWORD_FILE', missingFile());
      expect(readDatabaseConfig()).toBeNull();
    });

    it('ignores DB_MIGRATION_PASSWORD_FILE', () => {
      configure();
      vi.stubEnv('DB_PASSWORD', 'app-secret');
      vi.stubEnv('DB_MIGRATION_PASSWORD_FILE', secretFile('m', 'migrator'));
      expect(JSON.stringify(readDatabaseConfig())).not.toContain('migrator');
    });
  });

  describe('readMigrationConfig', () => {
    const configure = () => {
      vi.stubEnv('DB_HOST', 'db');
      vi.stubEnv('DB_PORT', '');
      vi.stubEnv('DB_NAME', 'jobdam');
      vi.stubEnv('DB_MIGRATION_USER', 'jobdam_migrator');
    };

    it('uses the migration account and DB_MIGRATION_PASSWORD_FILE', () => {
      configure();
      vi.stubEnv('DB_USER', 'jobdam_app');
      vi.stubEnv('DB_PASSWORD', 'app-secret');
      vi.stubEnv('DB_MIGRATION_PASSWORD', 'from-env');
      vi.stubEnv('DB_MIGRATION_PASSWORD_FILE', secretFile('m', 'm-secret\n'));
      expect(readMigrationConfig()).toMatchObject({
        host: 'db',
        port: 3306,
        database: 'jobdam',
        user: 'jobdam_migrator',
        password: 'm-secret',
      });
    });

    it('uses DB_MIGRATION_PASSWORD without a file', () => {
      configure();
      vi.stubEnv('DB_MIGRATION_PASSWORD', 'from-env');
      expect(readMigrationConfig()).toMatchObject({ password: 'from-env' });
    });

    it('fails when the password file is missing, without the path', () => {
      configure();
      const path = missingFile();
      vi.stubEnv('DB_MIGRATION_PASSWORD_FILE', path);
      const error = (() => {
        try {
          readMigrationConfig();
        } catch (e) {
          return e as Error;
        }
      })();
      expect(error?.message).toBe('Cannot read DB_MIGRATION_PASSWORD_FILE');
      expect(error?.message).not.toContain(path);
    });

    it.each(['DB_HOST', 'DB_NAME', 'DB_MIGRATION_USER'])(
      'fails when %s is missing',
      (key) => {
        configure();
        vi.stubEnv(key, '');
        expect(() => readMigrationConfig()).toThrow(MIGRATION_NOT_CONFIGURED);
      },
    );
  });
});
