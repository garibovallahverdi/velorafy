import { Module } from '@nestjs/common';
import { BillingModule } from '@/billing/billing.module';
import { PrismaModule } from '@/prisma/prisma.module';
import { MusicController } from './music.controller';
import { MusicService } from './music.service';
import { CoverArtService } from './cover-art.service';
import { LibraryService } from './library.service';

@Module({
  imports: [PrismaModule, BillingModule],
  controllers: [MusicController],
  providers: [MusicService, CoverArtService, LibraryService],
  exports: [MusicService, LibraryService],
})
export class MusicModule {}
