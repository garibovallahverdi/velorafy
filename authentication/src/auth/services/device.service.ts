// src/auth/services/device.service.ts
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { DeviceType, LocationChangeType } from '@prisma/client';
import { EmailService } from '@/email/email.service';
import { AuditService } from './audit.service';
import * as crypto from 'crypto';
import axios from 'axios';
import { DeviceFingerprintDto, FingerprintComputationResult, NormalizedDeviceFingerprint, FingerprintSignalSummary } from '../dto';

export interface LocationInfo {
  country: string;
  region: string;
  city: string;
  timezone: string;
  latitude?: number;
  longitude?: number;
  isp?: string;
  org?: string;
  as?: string;
}

export type DeviceLocationSnapshot = {
  location?: string | null;
  locationInfo?: string | null;
  lastLocationInfo?: string | null;
};

@Injectable()
export class DeviceService {
  private static readonly FINGERPRINT_VERSION = 2;
  private readonly LOCATION_CACHE_TTL = 5 * 60 * 1000;
  private readonly locationCache = new Map<string, { data: LocationInfo; expiresAt: number }>();

  constructor(
    private prisma: PrismaService,
    private emailService: EmailService,
    private auditService: AuditService,
  ) {}

  generateFingerprint(
    fingerprint?: DeviceFingerprintDto,
    userAgent?: string,
    _ipAddress?: string,
  ): FingerprintComputationResult {
    const normalized = this.normalizeFingerprintData(fingerprint, userAgent);
    const serialized = JSON.stringify(this.sortObject(normalized));
    const hash = crypto.createHash('sha256').update(serialized).digest('hex');
    const signals = this.evaluateFingerprintSignals(normalized);

    return {
      hash,
      version: normalized.version ?? DeviceService.FINGERPRINT_VERSION,
      normalized,
      uniquenessScore: signals.score,
      signals,
    };
  }

  private normalizeFingerprintData(
    fingerprint?: DeviceFingerprintDto,
    userAgent?: string,
  ): NormalizedDeviceFingerprint {
    const payload = fingerprint ?? ({} as DeviceFingerprintDto);
    const storage = (payload.storage ?? {}) as Record<string, unknown>;
    const languagesSource = [
      ...(Array.isArray(payload.languages) ? payload.languages : []),
      payload.language,
    ].filter(Boolean);

    const normalized: NormalizedDeviceFingerprint = {
      version: DeviceService.FINGERPRINT_VERSION,
      userAgent: this.buildUserAgentMeta(userAgent ?? payload.userAgent),
      locale: this.cleanObject({
        primary: this.normalizeString(payload.language, true),
        languages: this.normalizeStringArray(languagesSource, true),
        timezone: this.normalizeString(payload.timezone),
      }),
      hardware: this.cleanObject({
        platform: this.normalizeString(payload.platform, true),
        cores: this.normalizeNumber(payload.hardwareConcurrency),
        memory: this.normalizeNumber((payload as any).deviceMemory ?? payload.deviceMemory),
        touchPoints: this.normalizeNumber((payload as any).maxTouchPoints ?? payload.maxTouchPoints),
        vendor: this.normalizeString((payload as any).vendor ?? payload.vendor, true),
        product: this.normalizeString((payload as any).product ?? payload.product, true),
      }),
      screen: this.cleanObject({
        width: this.normalizeNumber(payload.screen?.width),
        height: this.normalizeNumber(payload.screen?.height),
        colorDepth: this.normalizeNumber(payload.screen?.colorDepth),
        pixelRatio: this.normalizeNumber(payload.pixelRatio ?? payload.screen?.pixelRatio),
      }),
      features: this.cleanObject({
        cookies: this.normalizeBoolean(payload.cookieEnabled),
        doNotTrack: this.normalizeString(payload.doNotTrack),
        localStorage: this.normalizeBoolean(storage.localStorage ?? (payload as any).localStorage),
        sessionStorage: this.normalizeBoolean(storage.sessionStorage ?? (payload as any).sessionStorage),
        indexedDB: this.normalizeBoolean(storage.indexedDB ?? (payload as any).indexedDB),
      }),
      renderers: this.cleanObject({
        canvas: this.hashValue(
          typeof payload.canvas === 'string' ? payload.canvas : JSON.stringify(payload.canvas),
        ),
        webgl: this.hashValue(
          typeof payload.webgl === 'string' ? payload.webgl : JSON.stringify(payload.webgl),
        ),
        audio: this.hashValue(
          typeof payload.audio === 'string' ? payload.audio : JSON.stringify(payload.audio),
        ),
      }),
      lists: this.cleanObject({
        plugins: this.normalizeStringArray(payload.plugins, true),
        fonts: this.normalizeStringArray(payload.fonts, true),
      }),
    };

    const cleaned = this.cleanObject(normalized) as NormalizedDeviceFingerprint | undefined;
    if (!cleaned) {
      return { version: DeviceService.FINGERPRINT_VERSION };
    }

    if (!cleaned.version) {
      cleaned.version = DeviceService.FINGERPRINT_VERSION;
    }

    return cleaned;
  }

  private buildUserAgentMeta(userAgent?: string) {
    if (!userAgent) return undefined;
    const { os, browser } = this.parseUserAgent(userAgent);
    const reducedSignature = this.reduceUserAgentSignature(os, browser);

    return this.cleanObject({
      hash: this.hashValue(userAgent),
      reducedHash: this.hashValue(reducedSignature),
      os,
      browser,
    });
  }

  private reduceUserAgentSignature(os: string, browser: string): string {
    return `${os}|${browser}`;
  }

  private evaluateFingerprintSignals(fingerprint: NormalizedDeviceFingerprint): FingerprintSignalSummary {
    const signals = [
      { name: 'ua.hash', weight: 3, present: Boolean(fingerprint.userAgent?.hash) },
      { name: 'ua.reduced', weight: 2, present: Boolean(fingerprint.userAgent?.reducedHash) },
      {
        name: 'screen.size',
        weight: 2,
        present: Boolean(fingerprint.screen?.width && fingerprint.screen?.height),
      },
      { name: 'screen.pixelRatio', weight: 1, present: Boolean(fingerprint.screen?.pixelRatio) },
      { name: 'hardware.cores', weight: 1, present: Boolean(fingerprint.hardware?.cores) },
      { name: 'hardware.memory', weight: 1, present: Boolean(fingerprint.hardware?.memory) },
      { name: 'hardware.touchPoints', weight: 1, present: Boolean(fingerprint.hardware?.touchPoints) },
      { name: 'renderers.canvas', weight: 3, present: Boolean(fingerprint.renderers?.canvas) },
      { name: 'renderers.webgl', weight: 3, present: Boolean(fingerprint.renderers?.webgl) },
      { name: 'renderers.audio', weight: 2, present: Boolean(fingerprint.renderers?.audio) },
      {
        name: 'lists.plugins',
        weight: 2,
        present: Boolean(fingerprint.lists?.plugins && fingerprint.lists.plugins.length >= 3),
      },
      {
        name: 'lists.fonts',
        weight: 2,
        present: Boolean(fingerprint.lists?.fonts && fingerprint.lists.fonts.length >= 5),
      },
      { name: 'locale.timezone', weight: 1, present: Boolean(fingerprint.locale?.timezone) },
      {
        name: 'locale.languages',
        weight: 1,
        present: Boolean(fingerprint.locale?.languages && fingerprint.locale.languages.length >= 2),
      },
      {
        name: 'features.storage',
        weight: 1,
        present: Boolean(
          fingerprint.features?.localStorage !== undefined || fingerprint.features?.indexedDB !== undefined,
        ),
      },
    ];

    const maximum = signals.reduce((sum, signal) => sum + signal.weight, 0);
    let earned = 0;
    const availableSignals: string[] = [];
    const missingSignals: string[] = [];

    for (const signal of signals) {
      if (signal.present) {
        earned += signal.weight;
        availableSignals.push(signal.name);
      } else {
        missingSignals.push(signal.name);
      }
    }

    const score = maximum ? Math.round((earned / maximum) * 100) : 0;

    return {
      score,
      availableSignals,
      missingSignals,
      totalSignals: signals.length,
      weighted: {
        earned,
        maximum,
      },
    };
  }

  private normalizeString(value: unknown, lower = false): string | undefined {
    if (value === undefined || value === null) return undefined;
    const str = String(value).trim();
    if (!str) return undefined;
    return lower ? str.toLowerCase() : str;
  }

  private normalizeNumber(value: unknown): number | undefined {
    if (value === undefined || value === null || value === '') return undefined;
    const num = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(num) ? num : undefined;
  }

  private normalizeBoolean(value: unknown): boolean | undefined {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value !== 0;
    if (typeof value === 'string') {
      const normalized = value.trim().toLowerCase();
      if (!normalized) return undefined;
      if (['true', '1', 'yes', 'y', 'on'].includes(normalized)) return true;
      if (['false', '0', 'no', 'n', 'off'].includes(normalized)) return false;
    }
    return undefined;
  }

  private normalizeStringArray(value: unknown, lower = false): string[] | undefined {
    if (value === undefined || value === null) return undefined;
    const array = Array.isArray(value) ? value : [value];
    const normalized = array
      .map((item) => this.normalizeString(item, lower))
      .filter((item): item is string => Boolean(item));
    if (!normalized.length) return undefined;
    const unique = Array.from(new Set(normalized));
    unique.sort();
    return unique;
  }

  private cleanObject<T>(value: T): T {
    if (Array.isArray(value)) {
      const cleanedArray = value
        .map((item) => this.cleanObject(item))
        .filter((item) => item !== undefined && !(Array.isArray(item) && !item.length));
      return (cleanedArray.length ? cleanedArray : undefined) as unknown as T;
    }

    if (value && typeof value === 'object') {
      const entries = Object.entries(value as Record<string, unknown>)
        .map(([key, val]) => [key, this.cleanObject(val)] as const)
        .filter(([, val]) => val !== undefined && !(Array.isArray(val) && !val.length));

      if (!entries.length) {
        return undefined as unknown as T;
      }

      return entries.reduce((acc, [key, val]) => {
        (acc as Record<string, unknown>)[key] = val;
        return acc;
      }, {} as Record<string, unknown>) as unknown as T;
    }

    if (value === undefined || value === null) {
      return undefined as unknown as T;
    }

    if (typeof value === 'string' && value.trim() === '') {
      return undefined as unknown as T;
    }

    return value;
  }

  private sortObject<T>(value: T): T {
    if (Array.isArray(value)) {
      return value.map((item) => this.sortObject(item)) as unknown as T;
    }

    if (value && typeof value === 'object') {
      const sortedKeys = Object.keys(value as Record<string, unknown>).sort();
      const result: Record<string, unknown> = {};
      for (const key of sortedKeys) {
        result[key] = this.sortObject((value as Record<string, unknown>)[key]);
      }
      return result as unknown as T;
    }

    return value;
  }

  private hashValue(value?: string): string | undefined {
    if (!value) return undefined;
    return crypto.createHash('sha256').update(value).digest('hex');
  }

  // IP ile konum belirleme
  async getLocationInfo(ipAddress?: string): Promise<LocationInfo> {
    if (!ipAddress || this.isPrivateIP(ipAddress)) {
      return this.getDefaultLocation();
    }

    const cached = this.locationCache.get(ipAddress);
    if (cached) {
      if (cached.expiresAt > Date.now()) {
        return cached.data;
      }
      this.locationCache.delete(ipAddress);
    }

    try {
      const response = await axios.get(
        `http://ip-api.com/json/${ipAddress}?fields=status,message,country,countryCode,region,regionName,city,zip,lat,lon,timezone,isp,org,as,query`,
        { timeout: 3000 },
      );

      if (response.data.status === 'success') {
        const result: LocationInfo = {
          country: response.data.country || 'Unknown',
          region: response.data.regionName || 'Unknown',
          city: response.data.city || 'Unknown',
          timezone: response.data.timezone || 'UTC',
          latitude: response.data.lat,
          longitude: response.data.lon,
          isp: response.data.isp,
          org: response.data.org,
          as: response.data.as,
        };
        this.locationCache.set(ipAddress, { data: result, expiresAt: Date.now() + this.LOCATION_CACHE_TTL });
        return result;
      }
    } catch (error) {
      console.warn('IP location service failed:', error.message);
    }

    return this.getDefaultLocation();
  }

  private isPrivateIP(ip: string): boolean {
    if (!ip) return true;
    
    if (ip === '::1' || ip === '127.0.0.1' || ip === 'localhost') return true;
    if (ip.startsWith('10.')) return true;
    if (ip.startsWith('192.168.')) return true;
    if (ip.startsWith('172.')) {
      const parts = ip.split('.');
      if (parts.length >= 2) {
        const secondOctet = parseInt(parts[1], 10);
        if (secondOctet >= 16 && secondOctet <= 31) return true;
      }
    }
    
    return false;
  }

  private getDefaultLocation(): LocationInfo {
    return {
      country: 'Unknown',
      region: 'Unknown',
      city: 'Unknown',
      timezone: 'UTC',
    };
  }

  private safeParseLocationInfo(info?: string | null): LocationInfo | null {
    if (!info) return null;
    try {
      const parsed = JSON.parse(info);
      if (parsed && typeof parsed === 'object') {
        return {
          country: parsed.country || 'Unknown',
          region: parsed.region || 'Unknown',
          city: parsed.city || 'Unknown',
          timezone: parsed.timezone || 'UTC',
          latitude: parsed.latitude,
          longitude: parsed.longitude,
          isp: parsed.isp,
          org: parsed.org,
          as: parsed.as,
        };
      }
    } catch {
      return null;
    }
    return null;
  }

  // Yardımcı metodlar
  parseUserAgent(userAgent?: string): { os: string; browser: string; type: DeviceType } {
    return { 
      os: this.getOSName(userAgent), 
      browser: this.getBrowserName(userAgent), 
      type: this.getDeviceType(userAgent) 
    };
  }

  generateSpecificDeviceName(deviceInfo: { os: string; browser: string }, _userAgent?: string): string {
    const timestamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
    return `${deviceInfo.os} - ${deviceInfo.browser} (${timestamp})`;
  }

  formatLocation(locationInfo?: LocationInfo | null): string {
    if (!locationInfo) return 'Unknown Location';
    const parts = [locationInfo.city, locationInfo.region, locationInfo.country].filter((p) => p && p !== 'Unknown');
    return parts.length ? parts.join(', ') : 'Unknown Location';
  }

  hasLocationChanged(previous: DeviceLocationSnapshot | null | undefined, newLocation: LocationInfo): boolean {
    if (!previous) return false;
    const last = this.safeParseLocationInfo(previous.lastLocationInfo ?? previous.locationInfo);
    if (!last) return false;
    if (last.country !== newLocation.country) return true;
    if (last.region !== newLocation.region) return true;
    if (last.city !== newLocation.city) return true;
    return false;
  }

  async handleLocationChange(
    device: any,
    previousSnapshot: DeviceLocationSnapshot | null,
    newLocation: LocationInfo,
    ipAddress?: string,
  ): Promise<void> {
    const previousInfo = this.safeParseLocationInfo(
      previousSnapshot?.locationInfo ?? previousSnapshot?.lastLocationInfo ?? undefined,
    );
    const previousLocation = previousSnapshot?.location ?? (previousInfo ? this.formatLocation(previousInfo) : null);

    await this.prisma.deviceLocationHistory.create({
      data: {
        deviceId: device.id,
        previousLocation: previousLocation ?? 'Unknown Location',
        newLocation: this.formatLocation(newLocation),
        previousLocationInfo: previousInfo ? JSON.stringify(previousInfo) : previousSnapshot?.locationInfo ?? null,
        newLocationInfo: JSON.stringify(newLocation),
        ipAddress,
        changeType: this.determineChangeType(previousInfo, newLocation),
        detectedAt: new Date(),
      },
    });

    await this.sendLocationChangeNotification(device, previousLocation ?? 'Unknown Location', newLocation);

    await this.auditService.log(
      'DEVICE_LOCATION_CHANGED',
      device.userId,
      'Device',
      device.id,
      { previousLocation: previousLocation ?? 'Unknown Location', newLocation: this.formatLocation(newLocation), ipAddress },
      ipAddress,
    );
  }

  determineChangeType(previousInfo: LocationInfo | null, newLocation: LocationInfo): LocationChangeType {
    if (!previousInfo) return LocationChangeType.CITY;
    if (previousInfo.country !== newLocation.country) return LocationChangeType.COUNTRY;
    if (previousInfo.region !== newLocation.region) return LocationChangeType.REGION;
    if (previousInfo.city !== newLocation.city) return LocationChangeType.CITY;
    return LocationChangeType.CITY;
  }

  // Public method for new device notification
  async sendNewDeviceNotification(device: any): Promise<void> {
    try {
      await this.emailService.sendNewDeviceNotification(
        device.user.email,
        `${device.user.firstName} ${device.user.lastName}`,
        device.name,
        device.location || 'Unknown Location',
        device.ipAddress || 'Unknown IP',
        new Date(),
      );
    } catch (e) {
      console.error('Failed to send new device notification:', e);
    }
  }

  private async sendLocationChangeNotification(
    device: any,
    previousLocation: string,
    newLocation: LocationInfo,
  ): Promise<void> {
    try {
      await this.emailService.sendLocationChangeNotification(
        device.user.email,
        `${device.user.firstName} ${device.user.lastName}`,
        device.name,
        previousLocation || 'Unknown',
        this.formatLocation(newLocation),
        device.ipAddress || 'Unknown IP',
        new Date(),
      );
    } catch (e) {
      console.error('Failed to send location change notification:', e);
    }
  }

  private getOSName(userAgent?: string): string {
    if (!userAgent) return 'UnknownOS';
    const ua = userAgent.toLowerCase();
    if (ua.includes('windows nt 10')) return 'Windows 10';
    if (ua.includes('windows nt 6.3')) return 'Windows 8.1';
    if (ua.includes('windows nt 6.2')) return 'Windows 8';
    if (ua.includes('windows nt 6.1')) return 'Windows 7';
    if (ua.includes('windows')) return 'Windows';
    if (ua.includes('mac os x')) {
      const m = ua.match(/mac os x ([\d_]+)/);
      return m ? `macOS ${m[1].replace(/_/g, '.')}` : 'macOS';
    }
    if (ua.includes('macintosh')) return 'Mac';
    if (ua.includes('linux')) return 'Linux';
    if (ua.includes('android')) {
      const m = ua.match(/android ([\d\.]+)/);
      return m ? `Android ${m[1]}` : 'Android';
    }
    if (ua.includes('iphone') || ua.includes('ipad')) {
      const m = ua.match(/os ([\d_]+)/);
      return m ? `iOS ${m[1].replace(/_/g, '.')}` : 'iOS';
    }
    return 'UnknownOS';
  }

  private getBrowserName(userAgent?: string): string {
    if (!userAgent) return 'UnknownBrowser';
    const ua = userAgent.toLowerCase();
    if (ua.includes('edg/')) {
      const m = ua.match(/edg\/([\d\.]+)/);
      return m ? `Edge ${m[1]}` : 'Edge';
    }
    if (ua.includes('opr/') || ua.includes('opera/')) {
      const m = ua.match(/(?:opr|opera)\/([\d\.]+)/);
      return m ? `Opera ${m[1]}` : 'Opera';
    }
    if (ua.includes('chrome/') && !ua.includes('edg')) {
      const m = ua.match(/chrome\/([\d\.]+)/);
      return m ? `Chrome ${m[1]}` : 'Chrome';
    }
    if (ua.includes('firefox/')) {
      const m = ua.match(/firefox\/([\d\.]+)/);
      return m ? `Firefox ${m[1]}` : 'Firefox';
    }
    if (ua.includes('safari/') && !ua.includes('chrome')) {
      const m = ua.match(/version\/([\d\.]+)/);
      return m ? `Safari ${m[1]}` : 'Safari';
    }
    return 'UnknownBrowser';
  }

  private getDeviceType(userAgent?: string): DeviceType {
    if (!userAgent) return DeviceType.WEB;
    const ua = userAgent.toLowerCase();
    if (/iphone|ipad|ipod/.test(ua)) return DeviceType.MOBILE_IOS;
    if (/android/.test(ua)) return /mobile/.test(ua) ? DeviceType.MOBILE_ANDROID : DeviceType.TABLET;
    if (/tablet|ipad/.test(ua)) return DeviceType.TABLET;
    if (/windows|macintosh|linux/.test(ua) && !/mobile|tablet/.test(ua)) return DeviceType.DESKTOP;
    if (/apiclient|postman|insomnia|curl/.test(ua)) return DeviceType.API;
    return DeviceType.WEB;
  }

  // Diğer metodlar...
  async getUserDevices(userId: string) {
    return this.prisma.device.findMany({
      where: { userId },
      include: {
        sessions: {
          where: { isActive: true },
          select: { id: true, expiresAt: true, createdAt: true, ipAddress: true },
        },
        locationHistory: { orderBy: { detectedAt: 'desc' }, take: 5 },
      },
      orderBy: { lastSeenAt: 'desc' },
    });
  }

  async removeDevice(userId: string, deviceId: string) {
    const device = await this.prisma.device.findFirst({ where: { id: deviceId, userId } });
    if (!device) throw new Error('Device not found');

    await this.prisma.$transaction([
      this.prisma.userSession.updateMany({ where: { deviceId }, data: { isActive: false } }),
      this.prisma.refreshToken.updateMany({ where: { deviceId }, data: { isRevoked: true } }),
      this.prisma.deviceLocationHistory.deleteMany({ where: { deviceId } }),
      this.prisma.device.delete({ where: { id: deviceId } }),
    ]);

    await this.auditService.log('DEVICE_REMOVED', userId, 'Device', deviceId, { deviceName: device.name });
    return { message: 'Device removed successfully' };
  }
}