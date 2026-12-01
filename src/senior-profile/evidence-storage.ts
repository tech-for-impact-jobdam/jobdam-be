import { Injectable } from '@nestjs/common';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export const EVIDENCE_STORAGE = Symbol('EVIDENCE_STORAGE');

export type FileMeta = { contentType: string; docType: string };
export type StoredFile = FileMeta & { data: Buffer; createdAt: Date };

/**
 * 증빙 사진 저장소. 키는 `<memberId>/<fileKey>` 형식이고 senior_experience.file_url에 그대로 저장한다.
 * 저장소가 정해지면(명세 9장 3번) 같은 인터페이스로 S3 구현을 추가해 바꿔 끼운다.
 */
export interface EvidenceStorage {
  put(key: string, data: Buffer, meta: FileMeta): Promise<void>;
  get(key: string): Promise<StoredFile | null>;
  delete(key: string): Promise<void>;
  /** prefix(`<memberId>/`) 아래 파일 키와 저장 시각 */
  list(prefix: string): Promise<{ key: string; createdAt: Date }[]>;
}

const FILE_KEY = /^ev_[0-9a-f]{32}$/;
/** senior_experience.file_url 중 이 저장소가 만든 키 */
export const EVIDENCE_KEY = /^[1-9]\d*\/ev_[0-9a-f]{32}$/;
const MEMBER = /^[1-9]\d*$/;

/** 경로 조작을 막기 위해 정해진 형식의 키만 받는다. */
export function storageKey(memberId: number, fileKey: string) {
  if (!MEMBER.test(String(memberId)) || !FILE_KEY.test(fileKey))
    throw new Error('Invalid evidence key');
  return `${memberId}/${fileKey}`;
}
export const isFileKey = (value: unknown): value is string =>
  typeof value === 'string' && FILE_KEY.test(value);

/**
 * 로컬 디스크 저장소. `<root>/<memberId>/<fileKey>.bin`과 형식·시각을 담은 `.json`을 둔다.
 * 컨테이너 안 디스크는 재배포 때 사라지므로 dev에서는 볼륨이나 S3가 필요하다.
 */
@Injectable()
export class LocalEvidenceStorage implements EvidenceStorage {
  private root() {
    return resolve(process.env.EVIDENCE_STORAGE_DIR || 'storage/evidence');
  }

  private paths(key: string) {
    const [member, fileKey] = key.split('/');
    storageKey(Number(member), fileKey ?? '');
    const dir = join(this.root(), member);
    return {
      dir,
      bin: join(dir, `${fileKey}.bin`),
      meta: join(dir, `${fileKey}.json`),
    };
  }

  async put(key: string, data: Buffer, meta: FileMeta) {
    const paths = this.paths(key);
    await mkdir(paths.dir, { recursive: true, mode: 0o700 });
    await writeFile(paths.bin, data, { mode: 0o600 });
    // 메타데이터를 나중에 써서, 메타가 있으면 사진도 온전히 저장된 것으로 본다.
    await writeFile(
      paths.meta,
      JSON.stringify({
        contentType: meta.contentType,
        docType: meta.docType,
        createdAt: new Date().toISOString(),
      }),
      { mode: 0o600 },
    );
  }

  async get(key: string): Promise<StoredFile | null> {
    const { bin, meta } = this.paths(key);
    try {
      const info = JSON.parse(await readFile(meta, 'utf8')) as FileMeta & {
        createdAt: string;
      };
      return {
        data: await readFile(bin),
        contentType: info.contentType,
        docType: info.docType,
        createdAt: new Date(info.createdAt),
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  async delete(key: string) {
    const { bin, meta } = this.paths(key);
    await rm(meta, { force: true });
    await rm(bin, { force: true });
  }

  async list(prefix: string) {
    const member = prefix.replace(/\/$/, '');
    if (!MEMBER.test(member)) throw new Error('Invalid evidence prefix');
    let names: string[];
    try {
      names = await readdir(join(this.root(), member));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const files: { key: string; createdAt: Date }[] = [];
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const fileKey = name.slice(0, -5);
      if (!FILE_KEY.test(fileKey)) continue;
      try {
        const info = JSON.parse(
          await readFile(join(this.root(), member, name), 'utf8'),
        ) as { createdAt: string };
        files.push({
          key: `${member}/${fileKey}`,
          createdAt: new Date(info.createdAt),
        });
      } catch {
        // 쓰는 중이거나 깨진 메타데이터는 건너뛴다.
      }
    }
    return files;
  }
}
