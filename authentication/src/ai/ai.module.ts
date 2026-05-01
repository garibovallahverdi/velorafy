import { Module } from '@nestjs/common';
import { UsernameSuggestionService } from './username-suggestion.service';

@Module({
  providers: [UsernameSuggestionService],
  exports: [UsernameSuggestionService],
})
export class AiModule {}
