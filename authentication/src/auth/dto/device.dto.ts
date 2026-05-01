import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsEnum, IsNumber, IsOptional, IsString } from 'class-validator';
import { DeviceType } from '@prisma/client';

export interface FingerprintSignalSummary {
  score: number;
  availableSignals: string[];
  missingSignals: string[];
  totalSignals: number;
  weighted: {
    earned: number;
    maximum: number;
  };
}

export interface NormalizedDeviceFingerprint {
  version: number;
  userAgent?: {
    hash?: string;
    reducedHash?: string;
    os?: string;
    browser?: string;
  };
  locale?: {
    primary?: string;
    languages?: string[];
    timezone?: string;
  };
  hardware?: {
    platform?: string;
    cores?: number;
    memory?: number;
    touchPoints?: number;
    vendor?: string;
    product?: string;
  };
  screen?: {
    width?: number;
    height?: number;
    colorDepth?: number;
    pixelRatio?: number;
  };
  features?: {
    cookies?: boolean;
    doNotTrack?: string;
    localStorage?: boolean;
    sessionStorage?: boolean;
    indexedDB?: boolean;
  };
  renderers?: {
    canvas?: string;
    webgl?: string;
    audio?: string;
  };
  lists?: {
    plugins?: string[];
    fonts?: string[];
  };
}

export interface FingerprintComputationResult {
  hash: string;
  version: number;
  normalized: NormalizedDeviceFingerprint;
  uniquenessScore: number;
  signals: FingerprintSignalSummary;
}

export interface DeviceRiskAssessment {
  trustScore: number;
  riskFactors: Array<{
    type: 'location' | 'timing' | 'fingerprint' | 'behavior' | 'network';
    severity: 'low' | 'medium' | 'high' | 'critical';
    description: string;
    score: number;
  }>;
  recommendation: 'allow' | 'challenge' | 'block';
  reasoning: string;
}

export interface DeviceSecuritySnapshot {
  firstSeen: Date;
  lastSeen: Date;
  loginCount: number;
  successfulLogins?: number;
  failedAttempts?: number;
  isCurrentDevice: boolean;
  trustScore: number;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
}

export interface DeviceSessionSummary {
  id: string;
  createdAt: Date;
  expiresAt: Date;
  ipAddress: string;
  location: string;
  isActive: boolean;
}

export interface EnhancedDeviceInfo {
  id: string;
  deviceId?: string | null;
  fingerprintHash: string;
  fingerprintVersion: number;
  fingerprintUniqueness: number;
  name: string;
  type: DeviceType;
  status: string;
  trustLevel: string;
  fingerprint?: NormalizedDeviceFingerprint;
  fingerprintSignals?: FingerprintSignalSummary;
  details?: {
    os?: {
      name?: string;
      version?: string;
      architecture?: string;
    };
    browser?: {
      name?: string;
      version?: string;
      engine?: string;
    };
    hardware?: {
      screen?: string;
      memory?: number;
      cores?: number;
      touchSupport?: boolean;
    };
    location?: {
      current?: string;
      history?: Array<{
        location: string;
        timestamp: Date;
        method: 'ip' | 'gps' | 'wifi';
      }>;
    };
    network?: {
      ipAddress?: string;
      isp?: string;
      vpnDetected?: boolean;
      torDetected?: boolean;
    };
  };
  security: DeviceSecuritySnapshot;
  sessions: DeviceSessionSummary[];
}

export class DeviceListResponse {
  @ApiProperty({ type: [Object] })
  devices: EnhancedDeviceInfo[];

  @ApiProperty()
  summary: {
    total: number;
    trusted: number;
    suspicious: number;
    blocked: number;
    currentDevice?: string;
    averageUniqueness?: number;
  };

  @ApiProperty({ type: [Object] })
  recommendations: Array<{
    deviceId: string;
    action: string;
    reason: string;
    priority: 'low' | 'medium' | 'high';
  }>;
}

export class DeviceAnalyticsResponse {
  @ApiProperty()
  analytics: {
    loginPatterns: {
      hourlyDistribution: number[];
      weeklyDistribution: number[];
      locationDistribution: Record<string, number>;
    };
    securityEvents: Array<{
      type: string;
      count: number;
      lastOccurrence: Date;
    }>;
    riskTrends: Array<{
      date: Date;
      riskScore: number;
      newThreats: number;
    }>;
    deviceEvolution: Array<{
      date: Date;
      totalDevices: number;
      newDevices: number;
      removedDevices: number;
    }>;
  };
}

export class DeviceTrustActionDto {
  @ApiProperty({ enum: ['trust', 'untrust', 'block', 'unblock', 'quarantine'] })
  @IsEnum(['trust', 'untrust', 'block', 'unblock', 'quarantine'])
  action: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  notifyUser?: boolean;
}

export class BulkDeviceActionDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  deviceIds: string[];

  @ApiProperty({ enum: ['remove', 'block', 'trust', 'quarantine'] })
  @IsEnum(['remove', 'block', 'trust', 'quarantine'])
  action: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}

export class DeviceSecurityPolicyDto {
  @ApiProperty()
  @IsNumber()
  maxDevicesPerUser: number;

  @ApiProperty()
  @IsNumber()
  deviceInactivityDays: number;

  @ApiProperty()
  @IsBoolean()
  requireTrustedDevices: boolean;

  @ApiProperty()
  @IsBoolean()
  autoBlockSuspiciousDevices: boolean;

  @ApiProperty()
  @IsNumber()
  trustScoreThreshold: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  blockedCountries?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enableBehavioralAnalysis?: boolean;
}