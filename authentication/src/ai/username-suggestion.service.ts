import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenerativeAI } from '@google/generative-ai';

@Injectable()
export class UsernameSuggestionService {
  private modelId: string;
  private client?: GoogleGenerativeAI;

  constructor(private readonly config: ConfigService) {
    const apiKey = this.config.get<string>('ai.geminiApiKey');
    this.modelId = this.config.get<string>('ai.geminiModel')!;
    if (apiKey) {
      this.client = new GoogleGenerativeAI(apiKey);
    }
  }

  /** Türkçe karakterleri sadeleştirir, karakter setini sınırlar ve uzunluğu kısar. */
  normalize(u: string): string {
    return (u || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's')
      .replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ç/g, 'c')
      .replace(/[^\w]/g, '')     // harf/rakam/_ dışını at
      .replace(/_+/g, '_')       // birden çok _
      .replace(/^_+|_+$/g, '')   // baş/son _
      .slice(0, 20);
  }

  private safeParseJsonArray(text: string): string[] {
    try {
      const cleaned = text.replace(/```json/gi, '```').replace(/```/g, '').trim();
      const parsed = JSON.parse(cleaned);
      return Array.isArray(parsed) ? parsed.filter(x => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }

  private fallback(base: string, count = 10): string[] {
    const core = this.normalize(base) || 'user';
    const y = new Date().getFullYear();
    const set = new Set<string>([
      core, `${core}${Math.floor(10 + Math.random()*89)}`,
      `${core}_${Math.floor(100 + Math.random()*900)}`,
      `${core}${y}`, `${core}_${(y % 100).toString().padStart(2,'0')}`,
      `${core}dev`, `real${core}`, `its${core}`, `${core}hub`, `${core}_x`,
    ].map(this.normalize));
    return Array.from(set).filter(Boolean).slice(0, count);
  }

  async suggest(baseUsername: string, count = 10): Promise<string[]> {
    const normalized = this.normalize(baseUsername);
    if (!this.client) {
      return this.fallback(normalized, count);
    }
    const model = this.client.getGenerativeModel({ model: this.modelId });

    const system = `
Sen bir kullanıcı adı üreticisisin.
Kurallar:
- Sadece JSON dizi döndür (["ornek1","ornek2",...]).
- ${count} adet üret.
- Maks 20 karakter, sadece harf/rakam/_ kullan.
- Küfür, hakaret, marka/kişilik ihlali yok.
- Orijinale yakın, okunabilir, akılda kalıcı.
- Aşırı "l33t" yok, tekrar yok.
`;

    const user = `
Temel kullanıcı adı: "${normalized}"
İpuçları:
- Türkçe karakterleri sadeleştir.
- Sade varyasyonlar, kısa sayılar (24, 99) veya yıl kullanımı kabul.
- "_" az kullanılmalı.
Sadece geçerli JSON dizi ver.
`;

    try {
      const resp = await model.generateContent({
        contents: [{ role: 'user', parts: [{ text: system + '\n' + user }] }],
        generationConfig: { temperature: 0.7, maxOutputTokens: 200 },
      });
      const text = resp.response.text();
      let list = this.safeParseJsonArray(text)
        .map(x => this.normalize(x))
        .filter(x => x && x !== normalized);

      if (list.length === 0) list = this.fallback(normalized, count);
      return Array.from(new Set(list)).slice(0, count);
    } catch {
      return this.fallback(normalized, count);
    }
  }
}
