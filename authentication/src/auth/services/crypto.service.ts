import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import * as speakeasy from 'speakeasy';
import * as QRCode from 'qrcode';

@Injectable()
export class CryptoService {
  private readonly appName: string;
  private readonly saltRounds = 12;

  constructor(private configService: ConfigService) {
    this.appName = this.configService.get<string>('APP_NAME', 'MyApp');
  }

  // ============= PASSWORD HASHING =============

  async hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, this.saltRounds);
  }

  async comparePassword(password: string, hashedPassword: string): Promise<boolean> {
    return bcrypt.compare(password, hashedPassword);
  }

  // ============= RANDOM TOKEN GENERATION =============

  generateRandomToken(length: number = 32): string {
    return crypto.randomBytes(length).toString('hex');
  }

  generateRandomString(length: number = 16): string {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let result = '';
    for (let i = 0; i < length; i++) {
      result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
  }

  // ============= 2FA METHODS =============

  generate2FASecret(): string {
    const secret = speakeasy.generateSecret({
      name: this.appName,
      length: 32,
    });

    return secret.base32;
  }

  async generate2FAQRCode(secret: string, userIdentifier: string): Promise<string> {
    const otpauthUrl = speakeasy.otpauthURL({
      secret: secret,
      label: `${this.appName}:${userIdentifier}`,
      issuer: this.appName,
      encoding: 'base32',
    });

    try {
      const qrCodeDataURL = await QRCode.toDataURL(otpauthUrl);
      return qrCodeDataURL;
    } catch (error) {
      throw new Error(`Failed to generate QR code: ${error.message}`);
    }
  }

  verify2FAToken(token: string, secret: string): boolean {
    return speakeasy.totp.verify({
      secret: secret,
      encoding: 'base32',
      token: token,
      window: 2, // Allow 2 time steps before/after current time (60 seconds window)
    });
  }

  // ============= 2FA BACKUP CODES =============

  generateBackupCodes(count: number = 8): string[] {
    const backupCodes: string[] = [];
    
    for (let i = 0; i < count; i++) {
      // Generate 8-character alphanumeric codes
      const code = this.generateRandomString(8).toLowerCase();
      // Format as XXXX-XXXX for better readability
      const formattedCode = `${code.substring(0, 4)}-${code.substring(4, 8)}`;
      backupCodes.push(formattedCode);
    }
    
    return backupCodes;
  }

  // ============= UTILITY METHODS =============

  generateJWTSecret(): string {
    return crypto.randomBytes(64).toString('hex');
  }

  generateSecureRandomNumber(min: number, max: number): number {
    const range = max - min + 1;
    const bytesNeeded = Math.ceil(Math.log2(range) / 8);
    const maxValid = Math.floor(256 ** bytesNeeded / range) * range - 1;
    
    let randomNumber;
    do {
      const randomBytes = crypto.randomBytes(bytesNeeded);
      randomNumber = parseInt(randomBytes.toString('hex'), 16);
    } while (randomNumber > maxValid);
    
    return min + (randomNumber % range);
  }

  hashMD5(value: string): string {
  return require('crypto').createHash('md5').update(value).digest('hex');
}
  // ============= PASSWORD STRENGTH VALIDATION =============

  validatePasswordStrength(password: string): {
    isValid: boolean;
    score: number;
    feedback: string[];
  } {
    const feedback: string[] = [];
    let score = 0;

    // Length check
    if (password.length >= 8) score += 1;
    else feedback.push('Password should be at least 8 characters long');

    if (password.length >= 12) score += 1;

    // Character variety checks
    if (/[a-z]/.test(password)) score += 1;
    else feedback.push('Password should contain lowercase letters');

    if (/[A-Z]/.test(password)) score += 1;
    else feedback.push('Password should contain uppercase letters');

    if (/[0-9]/.test(password)) score += 1;
    else feedback.push('Password should contain numbers');

    if (/[^a-zA-Z0-9]/.test(password)) score += 1;
    else feedback.push('Password should contain special characters');

    // Common patterns check
    if (!/(.)\1{2,}/.test(password)) score += 1;
    else feedback.push('Password should not contain repeated characters');

    return {
      isValid: score >= 4,
      score,
      feedback,
    };
  }
}