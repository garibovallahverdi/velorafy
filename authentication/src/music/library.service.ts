import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';

const PLAYLIST_NAME_MAX = 120;
const COVER_PALETTE = [
  '#5B21B6',
  '#7C3AED',
  '#DB2777',
  '#F472B6',
  '#0EA5E9',
  '#22D3EE',
  '#10B981',
  '#F59E0B',
  '#EF4444',
];

/**
 * User-scoped library: liked tracks + playlists.  Kept separate from
 * MusicService so the music generation service stays focused on jobs.
 */
@Injectable()
export class LibraryService {
  constructor(private readonly prisma: PrismaService) {}

  // ---------- liked tracks ----------

  async likeTrack(userId: string, jobId: string): Promise<{ liked: boolean }> {
    await this.assertJobOwnership(userId, jobId);
    await this.prisma.likedTrack.upsert({
      where: { userId_jobId: { userId, jobId } },
      create: { userId, jobId },
      update: {},
    });
    return { liked: true };
  }

  async unlikeTrack(userId: string, jobId: string): Promise<{ liked: boolean }> {
    await this.prisma.likedTrack.deleteMany({ where: { userId, jobId } });
    return { liked: false };
  }

  async toggleLike(
    userId: string,
    jobId: string,
  ): Promise<{ liked: boolean }> {
    const existing = await this.prisma.likedTrack.findUnique({
      where: { userId_jobId: { userId, jobId } },
    });
    if (existing) return this.unlikeTrack(userId, jobId);
    return this.likeTrack(userId, jobId);
  }

  async listLiked(
    userId: string,
    query: { limit?: number; offset?: number } = {},
  ) {
    const limit = Math.min(Math.max(Number(query.limit || 50), 1), 100);
    const offset = Math.max(Number(query.offset || 0), 0);

    const [rows, total] = await Promise.all([
      this.prisma.likedTrack.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip: offset,
        include: {
          job: {
            include: { files: true },
          },
        },
      }),
      this.prisma.likedTrack.count({ where: { userId } }),
    ]);

    return {
      items: rows
        .map((row) => row.job)
        .filter((job) => job && job.status !== 'failed'),
      total,
      limit,
      offset,
    };
  }

  /** Quick lookup: which of these jobIds the user has liked. */
  async likedSet(userId: string, jobIds: string[]): Promise<string[]> {
    if (!jobIds || jobIds.length === 0) return [];
    const rows = await this.prisma.likedTrack.findMany({
      where: { userId, jobId: { in: jobIds } },
      select: { jobId: true },
    });
    return rows.map((r) => r.jobId);
  }

  // ---------- playlists ----------

  async createPlaylist(
    userId: string,
    body: { name?: string; description?: string },
  ) {
    const name = String(body?.name || '').trim().slice(0, PLAYLIST_NAME_MAX);
    if (!name) throw new BadRequestException('Playlist name is required.');

    const palette = COVER_PALETTE[Math.floor(Math.random() * COVER_PALETTE.length)];
    return this.prisma.playlist.create({
      data: {
        userId,
        name,
        description: body?.description || null,
        coverColor: palette,
      },
    });
  }

  async renamePlaylist(
    userId: string,
    playlistId: string,
    body: { name?: string; description?: string },
  ) {
    const playlist = await this.findOwnedPlaylist(userId, playlistId);
    const data: { name?: string; description?: string | null } = {};
    if (typeof body?.name === 'string') {
      const next = body.name.trim().slice(0, PLAYLIST_NAME_MAX);
      if (!next) throw new BadRequestException('Playlist name cannot be empty.');
      data.name = next;
    }
    if (typeof body?.description === 'string') {
      data.description = body.description.trim() || null;
    }
    return this.prisma.playlist.update({
      where: { id: playlist.id },
      data,
    });
  }

  async deletePlaylist(userId: string, playlistId: string) {
    const playlist = await this.findOwnedPlaylist(userId, playlistId);
    await this.prisma.playlist.delete({ where: { id: playlist.id } });
    return { ok: true };
  }

  async listPlaylists(userId: string) {
    const rows = await this.prisma.playlist.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      include: {
        _count: { select: { items: true } },
        items: {
          take: 1,
          orderBy: { position: 'asc' },
          include: {
            job: { select: { id: true, prompt: true, coverUrl: true } },
          },
        },
      },
    });

    return {
      items: rows.map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        coverColor: p.coverColor,
        coverPreview: p.items[0]?.job?.coverUrl || null,
        trackCount: p._count.items,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
      })),
    };
  }

  async getPlaylist(userId: string, playlistId: string) {
    const playlist = await this.prisma.playlist.findFirst({
      where: { id: playlistId, userId },
      include: {
        items: {
          orderBy: [{ position: 'asc' }, { addedAt: 'asc' }],
          include: {
            job: {
              include: { files: true },
            },
          },
        },
      },
    });
    if (!playlist) throw new NotFoundException('Playlist not found.');

    return {
      id: playlist.id,
      name: playlist.name,
      description: playlist.description,
      coverColor: playlist.coverColor,
      createdAt: playlist.createdAt,
      updatedAt: playlist.updatedAt,
      tracks: playlist.items
        .filter((item) => item.job && item.job.status !== 'failed')
        .map((item) => ({
          itemId: item.id,
          position: item.position,
          addedAt: item.addedAt,
          job: item.job,
        })),
    };
  }

  async addToPlaylist(
    userId: string,
    playlistId: string,
    jobId: string,
  ) {
    await this.findOwnedPlaylist(userId, playlistId);
    await this.assertJobOwnership(userId, jobId);

    const last = await this.prisma.playlistItem.findFirst({
      where: { playlistId },
      orderBy: { position: 'desc' },
      select: { position: true },
    });
    const nextPosition = (last?.position ?? -1) + 1;

    await this.prisma.playlistItem.upsert({
      where: { playlistId_jobId: { playlistId, jobId } },
      create: { playlistId, jobId, position: nextPosition },
      update: {},
    });
    await this.prisma.playlist.update({
      where: { id: playlistId },
      data: { updatedAt: new Date() },
    });
    return { ok: true };
  }

  async removeFromPlaylist(
    userId: string,
    playlistId: string,
    itemId: string,
  ) {
    await this.findOwnedPlaylist(userId, playlistId);
    await this.prisma.playlistItem.deleteMany({
      where: { id: itemId, playlistId },
    });
    return { ok: true };
  }

  // ---------- helpers ----------

  private async findOwnedPlaylist(userId: string, playlistId: string) {
    const row = await this.prisma.playlist.findFirst({
      where: { id: playlistId, userId },
    });
    if (!row) throw new NotFoundException('Playlist not found.');
    return row;
  }

  private async assertJobOwnership(userId: string, jobId: string) {
    const row = await this.prisma.musicJob.findFirst({
      where: { id: jobId, userId },
      select: { id: true },
    });
    if (!row) throw new NotFoundException('Track not found.');
  }
}
