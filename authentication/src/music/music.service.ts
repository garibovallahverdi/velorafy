import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readFile, unlink } from 'node:fs/promises';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '@/prisma/prisma.service';
import { QuotaService } from '@/billing/quota.service';
import { CreateMusicJobDto, MODEL_VARIANTS, ModelVariant, MusicJobQueryDto } from './dto/music.dto';
import { CoverArtService } from './cover-art.service';
import axios, { AxiosRequestConfig, Method } from 'axios';
import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

type ParsedTaskRow = {
  taskId?: string;
  status: number;
  parsedResult: unknown;
};

type ModelItem = {
  id: string;
  name: string;
};

@Injectable()
export class MusicService {
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly quota: QuotaService,
    private readonly coverArt: CoverArtService,
  ) {}

  private get aceBaseUrl(): string {
    return String(this.config.get<string>('ACE_BASE_URL') || '').replace(/\/+$/, '');
  }

  private get aceAuthToken(): string {
    return String(this.config.get<string>('ACE_AUTH_TOKEN') || '').trim();
  }

  private get aceAuthMode(): string {
    return String(this.config.get<string>('ACE_AUTH_MODE') || 'bearer').trim().toLowerCase();
  }

  private get acePollIntervalMs(): number {
    return Number(this.config.get<number>('ACE_POLL_INTERVAL_MS') || 3000);
  }

  private get acePollTimeoutMs(): number {
    return Number(this.config.get<number>('ACE_POLL_TIMEOUT_MS') || 600000);
  }

  private get supabaseUrl(): string {
    return String(this.config.get<string>('SUPABASE_URL') || '').replace(/\/+$/, '');
  }

  private get supabaseServiceRoleKey(): string {
    return String(this.config.get<string>('SUPABASE_SERVICE_ROLE_KEY') || '').trim();
  }

  private get supabaseBucket(): string {
    return String(
      this.config.get<string>('SUPABASE_STORAGE_BUCKET') ||
        this.config.get<string>('BUCKET_NAME') ||
        'music-files',
    ).trim();
  }

  private get supabasePublicBaseUrl(): string {
    return String(this.config.get<string>('SUPABASE_PUBLIC_BASE_URL') || '').replace(/\/+$/, '');
  }

  private get s3AccessKey(): string {
    return String(
      this.config.get<string>('S3_ACCESS_KEY') ||
        this.config.get<string>('SUPABASE_S3_ACCESS_KEY') ||
        '',
    ).trim();
  }

  private get s3SecretKey(): string {
    return String(
      this.config.get<string>('S3_SECRET_KEY') ||
        this.config.get<string>('SUPABASE_S3_SECRET_KEY') ||
        '',
    ).trim();
  }

  private get s3Endpoint(): string {
    return String(
      this.config.get<string>('S3_ENDPOINT') ||
        this.config.get<string>('SUPABASE_S3_ENDPOINT') ||
        '',
    )
      .trim()
      .replace(/\/+$/, '');
  }

  private get s3Region(): string {
    return String(
      this.config.get<string>('REGION_NAME') ||
        this.config.get<string>('S3_REGION') ||
        this.config.get<string>('SUPABASE_S3_REGION') ||
        'ap-southeast-2',
    ).trim();
  }

  private get hasS3Config(): boolean {
    return Boolean(this.s3Endpoint && this.s3AccessKey && this.s3SecretKey);
  }

  private ensureAceConfigured(): void {
    if (!this.aceBaseUrl || !/^https?:\/\//.test(this.aceBaseUrl)) {
      throw new BadRequestException('ACE_BASE_URL is missing or invalid.');
    }
  }

  private buildAuthHeaders(extra: Record<string, string> = {}): Record<string, string> {
    if (this.aceAuthMode === 'bearer' && this.aceAuthToken) {
      return {
        ...extra,
        Authorization: `Bearer ${this.aceAuthToken}`,
      };
    }

    return extra;
  }

  private withAiToken(payload: Record<string, unknown>): Record<string, unknown> {
    if (this.aceAuthMode === 'none' || !this.aceAuthToken) {
      return payload;
    }

    if (!('ai_token' in payload)) {
      return { ...payload, ai_token: this.aceAuthToken };
    }

    return payload;
  }

  private normalizePath(endpoint: string): string {
    if (!endpoint) return '/';
    return endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  }

  private async aceRequest<T = unknown>(
    method: Method,
    endpoint: string,
    data?: Record<string, unknown>,
    extraConfig?: AxiosRequestConfig,
  ): Promise<{ ok: boolean; status: number; data: T; headers: Record<string, unknown> }> {
    this.ensureAceConfigured();
    const headers = this.buildAuthHeaders({
      'Content-Type': 'application/json',
    });

    const response = await axios.request<T>({
      method,
      baseURL: this.aceBaseUrl,
      url: this.normalizePath(endpoint),
      data: data ? this.withAiToken(data) : undefined,
      timeout: 120000,
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
      validateStatus: () => true,
      headers,
      ...extraConfig,
    });

    return {
      ok: response.status >= 200 && response.status < 300,
      status: response.status,
      data: response.data,
      headers: (response.headers || {}) as Record<string, unknown>,
    };
  }

  private unwrapData(payload: any): any {
    if (payload && typeof payload === 'object' && 'data' in payload) {
      return payload.data;
    }
    return payload;
  }

  private normalizeModelItems(payload: unknown): ModelItem[] {
    const out = new Map<string, ModelItem>();

    const addModel = (value: unknown) => {
      if (typeof value === 'string') {
        const id = value.trim();
        if (!id) return;
        out.set(id, { id, name: id });
        return;
      }

      if (!value || typeof value !== 'object') {
        return;
      }

      const obj = value as Record<string, unknown>;
      const idCandidate =
        (typeof obj.id === 'string' && obj.id) ||
        (typeof obj.model === 'string' && obj.model) ||
        (typeof obj.name === 'string' && obj.name) ||
        (typeof obj.model_name === 'string' && obj.model_name) ||
        '';
      const nameCandidate =
        (typeof obj.name === 'string' && obj.name) ||
        (typeof obj.display_name === 'string' && obj.display_name) ||
        (typeof obj.title === 'string' && obj.title) ||
        (typeof obj.model === 'string' && obj.model) ||
        idCandidate;

      const id = String(idCandidate || '').trim();
      const name = String(nameCandidate || '').trim() || id;
      if (!id) return;

      out.set(id, { id, name });
    };

    const scan = (node: unknown) => {
      if (Array.isArray(node)) {
        node.forEach((item) => {
          addModel(item);
          scan(item);
        });
        return;
      }

      if (!node || typeof node !== 'object') {
        return;
      }

      const obj = node as Record<string, unknown>;
      addModel(obj);
      for (const value of Object.values(obj)) {
        if (Array.isArray(value) || (value && typeof value === 'object')) {
          scan(value);
        }
      }
    };

    scan(payload);
    return Array.from(out.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  async listModels(): Promise<{ items: ModelItem[]; source: string }> {
    this.ensureAceConfigured();

    const candidates = [
      '/v1/models',
      '/models',
      '/api/models',
      '/v1/model_inventory',
      '/model_inventory',
      '/api/model_inventory',
    ];

    for (const path of candidates) {
      try {
        const resp = await this.aceRequest<any>('GET', path);
        if (!resp.ok) continue;
        const body = this.unwrapData(resp.data);
        const items = this.normalizeModelItems(body);
        if (items.length > 0) {
          return { items, source: path };
        }
      } catch {
        continue;
      }
    }

    return {
      items: [],
      source: 'none',
    };
  }

  async uploadSourceFile(
    userId: string,
    file: {
      buffer?: Buffer;
      path?: string;
      mimetype?: string;
      size?: number;
      originalname?: string;
      filename?: string;
    },
  ): Promise<{
    ok: boolean;
    bucket: string;
    path: string;
    publicUrl: string;
    mimeType: string;
    sizeBytes: number;
  }> {
    let buffer = file?.buffer;
    if ((!buffer || buffer.length === 0) && file?.path) {
      buffer = await readFile(file.path);
      try {
        await unlink(file.path);
      } catch {
        // no-op: temp cleanup best-effort
      }
    }

    if (!buffer || buffer.length === 0) {
      throw new BadRequestException('Empty file upload.');
    }

    const mimeType = String(file?.mimetype || 'application/octet-stream');
    const objectPath = this.buildSourceObjectPath(
      userId,
      file?.originalname || file?.filename,
    );
    const uploaded = await this.uploadToSupabase(objectPath, buffer, mimeType);

    return {
      ok: true,
      bucket: uploaded.bucket,
      path: uploaded.path,
      publicUrl: uploaded.publicUrl,
      mimeType,
      sizeBytes: Number(file?.size || buffer.length),
    };
  }

  private parseTaskRow(row: any): ParsedTaskRow {
    let parsedResult: unknown = null;
    const raw = row?.result;

    if (typeof raw === 'string') {
      try {
        parsedResult = JSON.parse(raw);
      } catch {
        parsedResult = raw;
      }
    } else {
      parsedResult = raw ?? null;
    }

    return {
      taskId: row?.task_id,
      status: Number(row?.status ?? 0),
      parsedResult,
    };
  }

  private collectAudioFileEntries(parsedResult: unknown): Array<{ source: string; hintName: string }> {
    const entries: Array<{ source: string; hintName: string }> = [];

    if (Array.isArray(parsedResult)) {
      parsedResult.forEach((item, index) => {
        if (item && typeof item === 'object' && typeof (item as any).file === 'string') {
          const source = (item as any).file as string;
          entries.push({
            source,
            hintName: `result_${index + 1}${path.extname(source) || '.mp3'}`,
          });
        }
      });
    } else if (parsedResult && typeof parsedResult === 'object') {
      const obj = parsedResult as Record<string, any>;
      if (Array.isArray(obj.audio_paths)) {
        obj.audio_paths.forEach((source: string, index: number) => {
          entries.push({
            source,
            hintName: `audio_${index + 1}${path.extname(source) || '.mp3'}`,
          });
        });
      }

      if (typeof obj.first_audio_path === 'string') {
        entries.push({ source: obj.first_audio_path, hintName: 'first_audio.mp3' });
      }
      if (typeof obj.second_audio_path === 'string') {
        entries.push({ source: obj.second_audio_path, hintName: 'second_audio.mp3' });
      }
    }

    const unique: Array<{ source: string; hintName: string }> = [];
    const seen = new Set<string>();
    for (const item of entries) {
      if (!item.source || seen.has(item.source)) continue;
      seen.add(item.source);
      unique.push(item);
    }
    return unique;
  }

  private buildAceFileUrl(fileUrlOrPath: string): string {
    const raw = String(fileUrlOrPath || '').trim();
    if (!raw) return raw;

    if (raw.startsWith('http://') || raw.startsWith('https://')) {
      try {
        const parsed = new URL(raw);
        if (parsed.searchParams.get('path')) {
          return parsed.toString();
        }

        const pathname = decodeURIComponent(parsed.pathname || '');
        if (pathname.startsWith('/app/') || pathname.startsWith('/tmp/') || pathname.startsWith('/var/')) {
          return `${this.aceBaseUrl}/v1/audio?path=${encodeURIComponent(pathname)}`;
        }
        return raw;
      } catch {
        return raw;
      }
    }

    if (raw.startsWith('/app/') || raw.startsWith('/tmp/') || raw.startsWith('/var/')) {
      return `${this.aceBaseUrl}/v1/audio?path=${encodeURIComponent(raw)}`;
    }

    return `${this.aceBaseUrl}/${raw.replace(/^\/+/, '')}`;
  }

  private async downloadFile(url: string): Promise<{ buffer: Buffer; contentType: string; size: number }> {
    const response = await axios.get<ArrayBuffer>(url, {
      responseType: 'arraybuffer',
      timeout: 120000,
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
      validateStatus: () => true,
      headers: this.buildAuthHeaders(),
    });

    if (response.status < 200 || response.status >= 300) {
      throw new BadRequestException(`Audio download failed with status ${response.status}.`);
    }

    const contentType = String(response.headers?.['content-type'] || 'audio/mpeg');
    const buffer = Buffer.from(response.data);
    return { buffer, contentType, size: buffer.length };
  }

  private getExtensionFromContentType(contentType: string): string {
    const normalized = String(contentType || '').toLowerCase();
    if (normalized.includes('flac')) return '.flac';
    if (normalized.includes('wav')) return '.wav';
    if (normalized.includes('ogg')) return '.ogg';
    if (normalized.includes('mpeg') || normalized.includes('mp3')) return '.mp3';
    return '.mp3';
  }

  private buildSupabaseObjectPath(userId: string, jobId: string, index: number, ext: string): string {
    const now = new Date();
    const dateFolder = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
      now.getDate(),
    ).padStart(2, '0')}`;
    return `${userId}/${dateFolder}/${jobId}_${String(index + 1).padStart(2, '0')}${ext}`;
  }

  private buildCoverObjectPath(userId: string, jobId: string, ext: string): string {
    const now = new Date();
    const dateFolder = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
      now.getDate(),
    ).padStart(2, '0')}`;
    return `${userId}/covers/${dateFolder}/${jobId}${ext}`;
  }

  /**
   * Generates a cover image for a completed job and stores it.  Runs as a
   * fire-and-forget background task so completion latency is not affected.
   * Caller should NOT await this in the main request handler; failures are
   * recorded on the job (`coverStatus = 'failed'`) and the client falls back to
   * the deterministic mesh placeholder rendered locally.
   */
  private async generateCoverInBackground(
    jobId: string,
    prompt: string,
    style?: string | null,
    lyrics?: string | null,
  ): Promise<void> {
    if (!this.coverArt.isConfigured()) {
      return;
    }

    try {
      await this.prisma.musicJob.update({
        where: { id: jobId },
        data: { coverStatus: 'generating' },
      });

      const coverPrompt = this.coverArt.buildPrompt(prompt, style, lyrics);
      const generated = await this.coverArt.generateCover(coverPrompt);

      if (!generated) {
        await this.prisma.musicJob.update({
          where: { id: jobId },
          data: { coverStatus: 'failed' },
        });
        return;
      }

      const job = await this.prisma.musicJob.findUnique({ where: { id: jobId } });
      if (!job) return;

      const ext = generated.mimeType.includes('jpeg') ? '.jpg' : '.png';
      const objectPath = this.buildCoverObjectPath(job.userId, jobId, ext);
      const uploaded = await this.uploadToSupabase(
        objectPath,
        generated.buffer,
        generated.mimeType,
      );

      await this.prisma.musicJob.update({
        where: { id: jobId },
        data: {
          coverUrl: uploaded.publicUrl,
          coverPrompt,
          coverStatus: 'ready',
        },
      });
    } catch (error) {
      try {
        await this.prisma.musicJob.update({
          where: { id: jobId },
          data: { coverStatus: 'failed' },
        });
      } catch {
        // best-effort
      }
    }
  }

  private buildSourceObjectPath(userId: string, originalName?: string): string {
    const now = new Date();
    const dateFolder = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
      now.getDate(),
    ).padStart(2, '0')}`;
    const originalExt = path.extname(String(originalName || '').trim());
    const ext = originalExt || '.bin';
    return `${userId}/sources/${dateFolder}/${randomUUID()}${ext}`;
  }

  private buildPublicUrl(pathname: string): string {
    if (this.supabasePublicBaseUrl) {
      return `${this.supabasePublicBaseUrl}/${this.encodeSupabasePath(pathname)}`;
    }

    if (this.supabaseUrl) {
      return `${this.supabaseUrl}/storage/v1/object/public/${this.supabaseBucket}/${this.encodeSupabasePath(
        pathname,
      )}`;
    }

    if (this.s3Endpoint) {
      const baseFromS3 = this.s3Endpoint.replace(/\/storage\/v1\/s3$/i, '');
      return `${baseFromS3}/storage/v1/object/public/${this.supabaseBucket}/${this.encodeSupabasePath(
        pathname,
      )}`;
    }

    return pathname;
  }

  private encodeSupabasePath(pathname: string): string {
    return pathname
      .split('/')
      .filter(Boolean)
      .map((segment) => encodeURIComponent(segment))
      .join('/');
  }

  private async uploadViaSupabaseRest(
    pathname: string,
    buffer: Buffer,
    contentType: string,
  ): Promise<{ bucket: string; path: string; publicUrl: string }> {
    if (!this.supabaseUrl || !this.supabaseServiceRoleKey) {
      throw new BadRequestException(
        'SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing. Music cannot be uploaded.',
      );
    }

    const encodedPath = this.encodeSupabasePath(pathname);
    const url = `${this.supabaseUrl}/storage/v1/object/${this.supabaseBucket}/${encodedPath}`;

    const response = await axios.post(url, buffer, {
      headers: {
        Authorization: `Bearer ${this.supabaseServiceRoleKey}`,
        apikey: this.supabaseServiceRoleKey,
        'Content-Type': contentType,
        'x-upsert': 'true',
      },
      timeout: 120000,
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
      validateStatus: () => true,
    });

    if (response.status < 200 || response.status >= 300) {
      throw new BadRequestException(`Supabase upload failed with status ${response.status}.`);
    }

    return {
      bucket: this.supabaseBucket,
      path: pathname,
      publicUrl: this.buildPublicUrl(pathname),
    };
  }

  private async uploadViaS3(
    pathname: string,
    buffer: Buffer,
    contentType: string,
  ): Promise<{ bucket: string; path: string; publicUrl: string }> {
    if (!this.hasS3Config) {
      throw new BadRequestException(
        'S3_ENDPOINT, S3_ACCESS_KEY or S3_SECRET_KEY is missing. Music cannot be uploaded.',
      );
    }

    const client = new S3Client({
      region: this.s3Region,
      endpoint: this.s3Endpoint,
      forcePathStyle: true,
      credentials: {
        accessKeyId: this.s3AccessKey,
        secretAccessKey: this.s3SecretKey,
      },
    });

    await client.send(
      new PutObjectCommand({
        Bucket: this.supabaseBucket,
        Key: pathname,
        Body: buffer,
        ContentType: contentType,
      }),
    );

    return {
      bucket: this.supabaseBucket,
      path: pathname,
      publicUrl: this.buildPublicUrl(pathname),
    };
  }

  private async uploadToSupabase(
    pathname: string,
    buffer: Buffer,
    contentType: string,
  ): Promise<{ bucket: string; path: string; publicUrl: string }> {
    if (this.hasS3Config) {
      return this.uploadViaS3(pathname, buffer, contentType);
    }
    return this.uploadViaSupabaseRest(pathname, buffer, contentType);
  }

  private async deleteViaSupabaseRest(pathname: string): Promise<void> {
    if (!this.supabaseUrl || !this.supabaseServiceRoleKey) {
      return;
    }

    const encodedPath = this.encodeSupabasePath(pathname);
    const url = `${this.supabaseUrl}/storage/v1/object/${this.supabaseBucket}/${encodedPath}`;

    await axios.delete(url, {
      headers: {
        Authorization: `Bearer ${this.supabaseServiceRoleKey}`,
        apikey: this.supabaseServiceRoleKey,
      },
      timeout: 60000,
      validateStatus: () => true,
    });
  }

  private async deleteViaS3(pathname: string): Promise<void> {
    if (!this.hasS3Config) {
      return;
    }

    const client = new S3Client({
      region: this.s3Region,
      endpoint: this.s3Endpoint,
      forcePathStyle: true,
      credentials: {
        accessKeyId: this.s3AccessKey,
        secretAccessKey: this.s3SecretKey,
      },
    });

    await client.send(
      new DeleteObjectCommand({
        Bucket: this.supabaseBucket,
        Key: pathname,
      }),
    );
  }

  private async deleteFromSupabase(pathname: string): Promise<void> {
    try {
      if (this.hasS3Config) {
        await this.deleteViaS3(pathname);
        return;
      }
      await this.deleteViaSupabaseRest(pathname);
    } catch {
      // Best-effort cleanup; DB row will still be removed.
    }
  }

  private async keepSingleOutputVersion(
    userId: string,
    jobId: string,
    files: any[],
    keepOutputVersion?: number,
  ): Promise<any[]> {
    if (!Array.isArray(files) || files.length <= 1) {
      return files || [];
    }

    const desired = Number.isInteger(keepOutputVersion) ? Number(keepOutputVersion) : 1;
    const keepIndex = Math.min(Math.max(desired - 1, 0), files.length - 1);
    const keepId = files[keepIndex]?.id;
    if (!keepId) {
      return files;
    }

    const toRemove = files.filter((file) => file?.id && file.id !== keepId);
    if (toRemove.length === 0) {
      return files;
    }

    await Promise.all(
      toRemove.map((file) => {
        const pathToDelete = String(file.supabasePath || '').trim();
        if (!pathToDelete) return Promise.resolve();
        return this.deleteFromSupabase(pathToDelete);
      }),
    );

    const removeIds = toRemove.map((file) => String(file.id));
    await this.prisma.musicFile.deleteMany({
      where: {
        id: { in: removeIds },
        userId,
        jobId,
      },
    });

    return this.prisma.musicFile.findMany({
      where: {
        userId,
        jobId,
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  private async queryTasks(taskIds: string[]): Promise<ParsedTaskRow[]> {
    const resp = await this.aceRequest<any>('POST', '/query_result', {
      task_id_list: taskIds,
    });

    if (!resp.ok) {
      throw new BadRequestException(`query_result failed (${resp.status}).`);
    }

    const data = this.unwrapData(resp.data);
    const list = Array.isArray(data) ? data : [];
    return list.map((row) => this.parseTaskRow(row));
  }

  private async waitForTask(
    taskId: string,
    pollIntervalMs: number,
    pollTimeoutMs: number,
  ): Promise<ParsedTaskRow> {
    const startedAt = Date.now();

    while (Date.now() - startedAt <= pollTimeoutMs) {
      const rows = await this.queryTasks([taskId]);
      const row = rows[0];

      if (!row) {
        await delay(pollIntervalMs);
        continue;
      }

      if (row.status === 1) {
        return row;
      }

      if (row.status === 2) {
        throw new BadRequestException(`ACE task failed: ${JSON.stringify(row.parsedResult)}`);
      }

      await delay(pollIntervalMs);
    }

    throw new BadRequestException(`ACE task timed out after ${pollTimeoutMs}ms.`);
  }

  private async persistTaskFiles(
    userId: string,
    jobId: string,
    taskId: string,
    parsedResult: unknown,
    saveToSupabase: boolean,
  ) {
    const entries = this.collectAudioFileEntries(parsedResult);
    if (entries.length === 0) {
      throw new BadRequestException('No audio files were found in ACE task result.');
    }

    const storedFiles = [];

    for (const [index, entry] of entries.entries()) {
      const downloadUrl = this.buildAceFileUrl(entry.source);
      const downloaded = await this.downloadFile(downloadUrl);
      const ext = this.getExtensionFromContentType(downloaded.contentType);
      const objectPath = this.buildSupabaseObjectPath(userId, jobId, index, ext);

      let supabaseRef: { bucket: string; path: string; publicUrl: string } | null = null;
      if (saveToSupabase) {
        supabaseRef = await this.uploadToSupabase(objectPath, downloaded.buffer, downloaded.contentType);
      }

      const record = await this.prisma.musicFile.create({
        data: {
          jobId,
          userId,
          supabaseBucket: supabaseRef?.bucket || this.supabaseBucket,
          supabasePath: supabaseRef?.path || objectPath,
          publicUrl: supabaseRef?.publicUrl || null,
          mimeType: downloaded.contentType,
          sizeBytes: downloaded.size,
          sourceUrl: downloadUrl,
        },
      });

      storedFiles.push(record);
    }

    return storedFiles;
  }

  private async submitTask(payload: Record<string, unknown>): Promise<{ taskId: string; raw: unknown }> {
    const resp = await this.aceRequest<any>('POST', '/release_task', payload);
    if (!resp.ok) {
      const upstreamError =
        (resp.data &&
          typeof resp.data === 'object' &&
          (((resp.data as any).error && String((resp.data as any).error)) ||
            ((resp.data as any).message && String((resp.data as any).message)))) ||
        '';
      const message = upstreamError
        ? `release_task failed (${resp.status}): ${upstreamError}`
        : `release_task failed (${resp.status}).`;
      throw new BadRequestException(message);
    }

    const body = this.unwrapData(resp.data);
    const taskId = body?.task_id;
    if (!taskId) {
      throw new BadRequestException('release_task response does not include task_id.');
    }

    return { taskId, raw: resp.data };
  }

  private async completeJob(
    userId: string,
    jobId: string,
    taskId: string,
    options?: {
      pollIntervalMs?: number;
      pollTimeoutMs?: number;
      saveToSupabase?: boolean;
      consumeQuota?: boolean;
      keepOutputVersion?: number;
    },
  ) {
    const pollIntervalMs = options?.pollIntervalMs || this.acePollIntervalMs;
    const pollTimeoutMs = options?.pollTimeoutMs || this.acePollTimeoutMs;
    const saveToSupabase = options?.saveToSupabase !== false;
    const consumeQuota = options?.consumeQuota !== false;
    const keepOutputVersion = options?.keepOutputVersion;

    const done = await this.waitForTask(taskId, pollIntervalMs, pollTimeoutMs);
    const files = await this.persistTaskFiles(userId, jobId, taskId, done.parsedResult, saveToSupabase);
    const keptFiles = await this.keepSingleOutputVersion(userId, jobId, files, keepOutputVersion);

    const currentQuota = await this.quota.getOrCreateQuota(userId);

    const job = await this.prisma.musicJob.update({
      where: { id: jobId },
      data: {
        status: 'completed',
        resultPayload: done.parsedResult as any,
        completedAt: new Date(),
      },
      include: { files: true },
    });

    if (consumeQuota) {
      await this.quota.consumeMusicGenerations(userId, currentQuota.subscriptionId, 1, {
        musicJobId: jobId,
        aceTaskId: taskId,
      });
    }

    // Cover art generation is intentionally fire-and-forget so completion
    // latency stays under the user's poll timeout.  Failures are recorded
    // on the job; client falls back to the mesh placeholder.
    if (!job.coverUrl) {
      void this.generateCoverInBackground(
        jobId,
        String(job.prompt || ''),
        job.style,
        typeof job.requestPayload === 'object' && job.requestPayload
          ? String((job.requestPayload as any).lyrics || '')
          : null,
      );
    }

    return {
      job,
      files: keptFiles,
      result: done.parsedResult,
    };
  }

  private normalizeClientTaskType(taskType: unknown): string {
    const raw = String(taskType || '').trim().toLowerCase();
    if (!raw) return '';

    if (raw === 'text_to_music') return 'text2music';
    return raw;
  }

  private detectVariantFromModel(modelName: unknown): ModelVariant {
    const text = String(modelName || '').trim().toLowerCase();
    if (!text) return 'xl-turbo';
    if (text.includes('turbo')) return 'xl-turbo';
    if (text.includes('sft')) return 'xl-sft';
    if (text.includes('base')) return 'xl-base';
    return 'xl-turbo';
  }

  private resolveVariant(declared: unknown, modelName: unknown): ModelVariant {
    const text = String(declared || '').trim().toLowerCase();
    if (text && (MODEL_VARIANTS as readonly string[]).includes(text)) {
      return text as ModelVariant;
    }
    return this.detectVariantFromModel(modelName);
  }

  private allowedTaskTypesForVariant(variant: ModelVariant): string[] {
    const turbo = ['text2music', 'repaint', 'cover', 'cover-nofsq'];
    const base = [...turbo, 'extract', 'lego', 'complete'];
    return variant === 'xl-base' ? base : turbo;
  }

  private gateForTurbo(payload: Record<string, unknown>): void {
    // TurboXL is distillation-accelerated and ignores CFG / shift / SDE.
    // Strip these fields so the request stays clean and self-documenting.
    const turboStripped = [
      'use_adg',
      'cfg_interval_start',
      'cfg_interval_end',
      'guidance_scale',
      'shift',
    ];
    for (const key of turboStripped) {
      if (key in payload) delete payload[key];
    }
    if (payload.infer_method && String(payload.infer_method).toLowerCase() !== 'ode') {
      payload.infer_method = 'ode';
    }
  }

  private normalizePayloadForAce(payload: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = { ...payload };
    const normalizedTaskType = this.normalizeClientTaskType(out.task_type);
    if (normalizedTaskType) {
      out.task_type = normalizedTaskType;
    } else {
      delete out.task_type;
    }

    const variant = this.resolveVariant(out.model_variant, out.model);
    out.model_variant = variant;

    if (typeof out.task_type === 'string') {
      const allowed = this.allowedTaskTypesForVariant(variant);
      if (!allowed.includes(String(out.task_type))) {
        throw new BadRequestException(
          `task_type '${out.task_type}' is not supported by model_variant '${variant}'. Allowed: ${allowed.join(', ')}.`,
        );
      }
    }

    if (variant === 'xl-turbo' || variant === 'xl-sft') {
      this.gateForTurbo(out);
    }

    if (out.task_type === 'text2music') {
      if (typeof out.prompt === 'string' && (!out.caption || typeof out.caption !== 'string')) {
        out.caption = out.prompt;
      }
      if (
        typeof out.style_prompt === 'string' &&
        (!out.caption || !String(out.caption).trim())
      ) {
        out.caption = out.style_prompt;
      }
      if (
        typeof out.target_style_prompt === 'string' &&
        (!out.caption || !String(out.caption).trim())
      ) {
        out.caption = out.target_style_prompt;
      }
      if (
        typeof out.bgm_style_prompt === 'string' &&
        (!out.caption || !String(out.caption).trim())
      ) {
        out.caption = out.bgm_style_prompt;
      }
    }

    return out;
  }

  async generate(userId: string, dto: CreateMusicJobDto) {
    const payloadPrompt =
      typeof dto.payload?.['prompt'] === 'string' ? String(dto.payload['prompt']) : '';
    const payloadModel =
      typeof dto.payload?.['model'] === 'string' ? String(dto.payload['model']) : undefined;
    const basePrompt = String(dto.prompt || payloadPrompt || '').trim();
    if (!basePrompt) {
      throw new BadRequestException('prompt is required');
    }

    await this.quota.checkMusicGenerations(userId, 1);

    const payload: Record<string, unknown> = {
      ...(dto.payload || {}),
      prompt: basePrompt,
      model: dto.model || payloadModel || 'v4.5-all',
    };

    if (dto.modelVariant) {
      payload.model_variant = dto.modelVariant;
    }

    if (dto.style) payload.style = dto.style;
    if (dto.lyrics) payload.lyrics = dto.lyrics;
    if (typeof dto.instrumental === 'boolean') payload.instrumental = dto.instrumental;

    const acePayload = this.normalizePayloadForAce(payload);

    // Per-plan feature & model gating.  Run after normalization so we check
    // the canonical task_type ("text2music") and the resolved model_variant.
    await this.quota.checkMusicFeatureAccess(userId, {
      taskType: typeof acePayload.task_type === 'string' ? acePayload.task_type : undefined,
      modelVariant:
        typeof acePayload.model_variant === 'string' ? acePayload.model_variant : undefined,
    });

    const created = await this.prisma.musicJob.create({
      data: {
        userId,
        prompt: basePrompt,
        model: String(acePayload.model || 'v4.5-all'),
        style: typeof acePayload.style === 'string' ? acePayload.style : null,
        requestPayload: acePayload as any,
        status: 'queued',
      },
    });

    try {
      const submitted = await this.submitTask(acePayload);
      const job = await this.prisma.musicJob.update({
        where: { id: created.id },
        data: {
          taskId: submitted.taskId,
          status: 'processing',
        },
      });

      if (dto.waitForCompletion === false) {
        return {
          ok: true,
          job,
          submit: submitted.raw,
        };
      }

      const completed = await this.completeJob(userId, created.id, submitted.taskId, {
        pollIntervalMs: dto.pollIntervalMs,
        pollTimeoutMs: dto.pollTimeoutMs,
        saveToSupabase: dto.saveToSupabase !== false,
        consumeQuota: true,
        keepOutputVersion: dto.keepOutputVersion,
      });

      return {
        ok: true,
        submit: submitted.raw,
        ...completed,
      };
    } catch (error: any) {
      await this.prisma.musicJob.update({
        where: { id: created.id },
        data: {
          status: 'failed',
          errorMessage: String(error?.message || error),
        },
      });
      throw error;
    }
  }

  async syncJob(userId: string, jobId: string, dto?: Partial<CreateMusicJobDto>) {
    const job = await this.prisma.musicJob.findFirst({
      where: { id: jobId, userId },
      include: { files: true },
    });
    if (!job) {
      throw new NotFoundException('Music job not found.');
    }

    if (job.status === 'completed' && job.files.length > 0) {
      if (dto?.keepOutputVersion && job.files.length > 1) {
        await this.keepSingleOutputVersion(userId, job.id, job.files as any[], dto.keepOutputVersion);
        const refreshed = await this.prisma.musicJob.findFirst({
          where: { id: jobId, userId },
          include: { files: true },
        });
        return { ok: true, job: refreshed, files: refreshed?.files || [], result: refreshed?.resultPayload };
      }
      return { ok: true, job, files: job.files, result: job.resultPayload };
    }

    if (!job.taskId) {
      throw new BadRequestException('This music job has no ACE task id.');
    }

    const alreadyCompleted = job.status === 'completed';
    const completed = await this.completeJob(userId, job.id, job.taskId, {
      pollIntervalMs: dto?.pollIntervalMs,
      pollTimeoutMs: dto?.pollTimeoutMs,
      saveToSupabase: dto?.saveToSupabase !== false,
      consumeQuota: !alreadyCompleted,
      keepOutputVersion: dto?.keepOutputVersion,
    });

    return { ok: true, ...completed };
  }

  async listJobs(userId: string, query: MusicJobQueryDto) {
    const limit = Math.min(Math.max(Number(query.limit || 20), 1), 100);
    const offset = Math.max(Number(query.offset || 0), 0);

    // Failed jobs are excluded so the library only surfaces playable tracks.
    const where = { userId, status: { not: 'failed' as const } };

    const [rows, total] = await Promise.all([
      this.prisma.musicJob.findMany({
        where,
        include: { files: true },
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip: offset,
      }),
      this.prisma.musicJob.count({ where }),
    ]);

    return {
      items: rows,
      total,
      limit,
      offset,
    };
  }

  async getJob(userId: string, jobId: string) {
    const row = await this.prisma.musicJob.findFirst({
      where: { id: jobId, userId },
      include: { files: true },
    });
    if (!row) {
      throw new NotFoundException('Music job not found.');
    }
    return row;
  }
}
