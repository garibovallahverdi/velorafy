import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';

/**
 * Generates album cover art for music jobs using the Gemini Image API.
 * Returns the binary image buffer; the caller is responsible for storage.
 */
@Injectable()
export class CoverArtService {
  private readonly logger = new Logger(CoverArtService.name);

  constructor(private readonly config: ConfigService) {}

  private get apiKey(): string {
    return String(this.config.get<string>('GEMINI_API_KEY') || '').trim();
  }

  private get model(): string {
    return String(
      this.config.get<string>('GEMINI_IMAGE_MODEL') || 'gemini-2.5-flash-image-preview',
    ).trim();
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  buildPrompt(prompt: string, style?: string | null, lyrics?: string | null): string {
    const parts: string[] = [
      'Album cover artwork for an AI-generated track.',
      'Square 1:1 composition, no text, no watermark.',
      'Minimalist, futuristic, high contrast, suitable for a music streaming thumbnail.',
    ];
    const description = String(prompt || '').trim();
    if (description) {
      parts.push(`Track description: ${description}.`);
    }
    if (style) {
      parts.push(`Style cues: ${style}.`);
    }
    if (lyrics) {
      const snippet = String(lyrics).split('\n').slice(0, 4).join(' ').slice(0, 200).trim();
      if (snippet) {
        parts.push(`Lyrical mood reference: ${snippet}.`);
      }
    }
    return parts.join(' ');
  }

  /**
   * Calls Gemini Image API and returns the first PNG/JPEG buffer it produces.
   * Returns null on any non-fatal failure (logged) so callers can fall back to
   * the deterministic mesh-cover placeholder rendered on the client.
   */
  async generateCover(prompt: string): Promise<{
    buffer: Buffer;
    mimeType: string;
  } | null> {
    if (!this.isConfigured()) {
      return null;
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      this.model,
    )}:generateContent?key=${encodeURIComponent(this.apiKey)}`;

    try {
      const response = await axios.post(
        url,
        {
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            responseModalities: ['IMAGE'],
          },
        },
        {
          timeout: 60000,
          validateStatus: () => true,
          headers: { 'Content-Type': 'application/json' },
        },
      );

      if (response.status < 200 || response.status >= 300) {
        this.logger.warn(
          `Gemini cover generation failed with status ${response.status}: ${JSON.stringify(
            response.data,
          ).slice(0, 240)}`,
        );
        return null;
      }

      const candidates = response.data?.candidates || [];
      for (const candidate of candidates) {
        const parts = candidate?.content?.parts || [];
        for (const part of parts) {
          const inline = part?.inlineData || part?.inline_data;
          if (inline?.data) {
            const mimeType = String(inline.mimeType || inline.mime_type || 'image/png');
            const buffer = Buffer.from(inline.data, 'base64');
            if (buffer.length > 0) {
              return { buffer, mimeType };
            }
          }
        }
      }
      this.logger.warn('Gemini response contained no inline image data.');
      return null;
    } catch (error: any) {
      this.logger.warn(`Gemini cover generation error: ${error?.message || error}`);
      return null;
    }
  }
}
