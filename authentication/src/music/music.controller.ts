import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { GetUser } from '@/auth/decorators/get-user.decorator';
import { Public } from '@/auth/guards';
import {
  AddToPlaylistDto,
  CreateMusicJobDto,
  CreatePlaylistDto,
  MusicJobQueryDto,
  UpdatePlaylistDto,
} from './dto/music.dto';
import { MusicService } from './music.service';
import { LibraryService } from './library.service';

@ApiTags('music')
@Controller('music')
export class MusicController {
  constructor(
    private readonly musicService: MusicService,
    private readonly libraryService: LibraryService,
  ) {}

  @Public()
  @Get('health')
  @ApiOperation({ summary: 'Music module health check' })
  health() {
    return { ok: true, service: 'music' };
  }

  @Get('models')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List available ACE music models' })
  listModels() {
    return this.musicService.listModels();
  }

  @Post('generate')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Generate music with ACE and save outputs to Supabase' })
  generate(@GetUser('id') userId: string, @Body() dto: CreateMusicJobDto) {
    return this.musicService.generate(userId, dto);
  }

  @Post('source/upload')
  @ApiBearerAuth()
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: {
        fileSize: 100 * 1024 * 1024,
      },
    }),
  )
  @ApiOperation({ summary: 'Upload a source audio file and return a public URL' })
  uploadSource(@GetUser('id') userId: string, @UploadedFile() file?: any) {
    if (!file || (!file.buffer && !file.path)) {
      throw new BadRequestException('file is required');
    }
    return this.musicService.uploadSourceFile(userId, file);
  }

  @Get('jobs')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List current user music generation jobs' })
  listJobs(@GetUser('id') userId: string, @Query() query: MusicJobQueryDto) {
    return this.musicService.listJobs(userId, query);
  }

  @Get('jobs/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get a single music generation job' })
  getJob(@GetUser('id') userId: string, @Param('id') id: string) {
    return this.musicService.getJob(userId, id);
  }

  @Post('jobs/:id/sync')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Poll ACE task and finalize a pending music job' })
  syncJob(
    @GetUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: Partial<CreateMusicJobDto>,
  ) {
    return this.musicService.syncJob(userId, id, dto);
  }

  // ============================================================
  // Liked tracks
  // ============================================================

  @Get('liked')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List the current user’s liked tracks' })
  listLiked(@GetUser('id') userId: string, @Query() query: any) {
    return this.libraryService.listLiked(userId, {
      limit: Number(query?.limit) || undefined,
      offset: Number(query?.offset) || undefined,
    });
  }

  @Post('liked/:jobId')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Like a track' })
  like(@GetUser('id') userId: string, @Param('jobId') jobId: string) {
    return this.libraryService.likeTrack(userId, jobId);
  }

  @Delete('liked/:jobId')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Unlike a track' })
  unlike(@GetUser('id') userId: string, @Param('jobId') jobId: string) {
    return this.libraryService.unlikeTrack(userId, jobId);
  }

  @Post('liked/:jobId/toggle')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Toggle like state for a track' })
  toggleLike(@GetUser('id') userId: string, @Param('jobId') jobId: string) {
    return this.libraryService.toggleLike(userId, jobId);
  }

  // ============================================================
  // Playlists
  // ============================================================

  @Get('playlists')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List the current user’s playlists' })
  listPlaylists(@GetUser('id') userId: string) {
    return this.libraryService.listPlaylists(userId);
  }

  @Post('playlists')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a playlist' })
  createPlaylist(
    @GetUser('id') userId: string,
    @Body() dto: CreatePlaylistDto,
  ) {
    return this.libraryService.createPlaylist(userId, dto);
  }

  @Get('playlists/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get a playlist with its tracks' })
  getPlaylist(@GetUser('id') userId: string, @Param('id') id: string) {
    return this.libraryService.getPlaylist(userId, id);
  }

  @Patch('playlists/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Rename or update playlist metadata' })
  updatePlaylist(
    @GetUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdatePlaylistDto,
  ) {
    return this.libraryService.renamePlaylist(userId, id, dto);
  }

  @Delete('playlists/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete a playlist (items removed)' })
  deletePlaylist(
    @GetUser('id') userId: string,
    @Param('id') id: string,
  ) {
    return this.libraryService.deletePlaylist(userId, id);
  }

  @Post('playlists/:id/items')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Add a track to a playlist' })
  addToPlaylist(
    @GetUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: AddToPlaylistDto,
  ) {
    return this.libraryService.addToPlaylist(userId, id, dto.jobId);
  }

  @Delete('playlists/:id/items/:itemId')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Remove an item from a playlist' })
  removeFromPlaylist(
    @GetUser('id') userId: string,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
  ) {
    return this.libraryService.removeFromPlaylist(userId, id, itemId);
  }
}
