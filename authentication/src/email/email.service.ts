import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';

@Injectable()
export class EmailService {
  private resend: Resend;
  private fromEmail: string;

  constructor(private configService: ConfigService) {
    this.resend = new Resend(this.configService.get<string>('RESEND_API_KEY'));
    this.fromEmail = this.configService.get<string>('FROM_EMAIL') || 'security@musahibe.az';
  }

  async sendVerificationEmailCode(email: string, code: string, name: string) {
    const { data, error } = await this.resend.emails.send({
      from: this.fromEmail,
      to: email,
      subject: 'Email Verification Code',
      html: `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Email Verification</title>
        </head>
        <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
          <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 30px; border-radius: 10px 10px 0 0; text-align: center;">
            <h1 style="color: white; margin: 0; font-size: 28px;">Welcome</h1>
          </div>
          
          <div style="background: #f8f9fa; padding: 30px; border-radius: 0 0 10px 10px; border: 1px solid #e9ecef;">
            <h2 style="color: #495057; margin-top: 0;">Hello ${name}!</h2>
            
            <p style="font-size: 16px; color: #6c757d;">
              Thank you for registering. To complete your registration and secure your account, please verify your email address using the code below.
            </p>
            
            <div style="background: white; border: 2px solid #667eea; border-radius: 10px; padding: 24px; margin: 24px 0; text-align: center;">
              <div style="font-size: 14px; color: #6c757d; margin-bottom: 10px;">Your verification code</div>
              <div style="font-size: 44px; margin: 0; color: #667eea; letter-spacing: 10px; font-family: 'Courier New', monospace; font-weight: bold;">
                ${code}
              </div>
            </div>
            
            <div style="background: #fff3cd; border: 1px solid #ffeaa7; border-radius: 5px; padding: 15px; margin: 20px 0;">
              <p style="margin: 0; color: #856404;">
                <strong>Security Notice:</strong> This code will expire in 10 minutes and can only be used once.
              </p>
            </div>
            
            <p style="color: #6c757d; font-size: 14px;">
              If you didn't create an account with us, please ignore this email and consider changing your email password if you suspect unauthorized access.
            </p>
            
            <hr style="border: none; border-top: 1px solid #e9ecef; margin: 30px 0;">
            
            <p style="color: #868e96; font-size: 12px; text-align: center;">
              Never share this code with anyone. Our staff will never ask for your verification code.
            </p>
          </div>
        </body>
        </html>
      `,
    });

    if (error) {
      console.error('Email sending error:', error);
      throw new Error('Failed to send verification email');
    }

    console.log('Verification email sent:', data);
  }

  async sendPasswordResetEmail(email: string, token: string, name: string) {
    const resetUrl = `${this.configService.get('FRONTEND_URL')}/auth/reset-password?token=${token}`;

    await this.resend.emails.send({
      from: this.fromEmail,
      to: email,
      subject: 'Password Reset Request',
      html: `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Password Reset</title>
        </head>
        <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
          <div style="background: linear-gradient(135deg, #ff6b6b 0%, #ee5a24 100%); padding: 30px; border-radius: 10px 10px 0 0; text-align: center;">
            <h1 style="color: white; margin: 0; font-size: 28px;">Password Reset Request</h1>
          </div>
          
          <div style="background: #f8f9fa; padding: 30px; border-radius: 0 0 10px 10px; border: 1px solid #e9ecef;">
            <h2 style="color: #495057; margin-top: 0;">Hello ${name},</h2>
            
            <p style="font-size: 16px; color: #6c757d;">
              We received a request to reset your password for your account. Click the button below to create a new password.
            </p>
            
            <div style="text-align: center; margin: 30px 0;">
              <a href="${resetUrl}" 
                 style="display: inline-block; background: #dc3545; color: white; padding: 15px 30px; text-decoration: none; border-radius: 5px; font-weight: bold; font-size: 16px;">
                Reset Password
              </a>
            </div>
            
            <div style="background: #f8d7da; border: 1px solid #f5c6cb; border-radius: 5px; padding: 15px; margin: 20px 0;">
              <p style="margin: 0; color: #721c24;">
                <strong>Security Alert:</strong> This link will expire in 1 hour. If you didn't request this reset, please ignore this email and ensure your account is secure.
              </p>
            </div>
            
            <hr style="border: none; border-top: 1px solid #e9ecef; margin: 30px 0;">
            
            <p style="color: #868e96; font-size: 12px; text-align: center;">
              If the button doesn't work, copy and paste this link:<br>
              <span style="word-break: break-all;">${resetUrl}</span>
            </p>
          </div>
        </body>
        </html>
      `,
    });
  }

  async sendNewDeviceNotification(
    email: string, 
    name: string, 
    deviceName: string, 
    location: string, 
    ipAddress: string, 
    loginTime: Date
  ) {
    await this.resend.emails.send({
      from: this.fromEmail,
      to: email,
      subject: '🔐 New Device Login Detected',
      html: `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>New Device Login</title>
        </head>
        <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
          <div style="background: linear-gradient(135deg, #ffa726 0%, #fb8c00 100%); padding: 30px; border-radius: 10px 10px 0 0; text-align: center;">
            <h1 style="color: white; margin: 0; font-size: 24px;">🔐 New Device Login Detected</h1>
          </div>
          
          <div style="background: #f8f9fa; padding: 30px; border-radius: 0 0 10px 10px; border: 1px solid #e9ecef;">
            <h2 style="color: #495057; margin-top: 0;">Hello ${name},</h2>
            
            <p style="font-size: 16px; color: #6c757d;">
              We detected a new login to your account from an unrecognized device.
            </p>
            
            <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #ffa726;">
              <h3 style="margin: 0 0 15px 0; color: #495057; font-size: 18px;">Login Details</h3>
              <table style="width: 100%; border-collapse: collapse;">
                <tr>
                  <td style="padding: 8px 0; color: #6c757d; font-weight: bold;">Device:</td>
                  <td style="padding: 8px 0; color: #495057;">${deviceName}</td>
                </tr>
                <tr>
                  <td style="padding: 8px 0; color: #6c757d; font-weight: bold;">Location:</td>
                  <td style="padding: 8px 0; color: #495057;">${location}</td>
                </tr>
                <tr>
                  <td style="padding: 8px 0; color: #6c757d; font-weight: bold;">IP Address:</td>
                  <td style="padding: 8px 0; color: #495057;">${ipAddress}</td>
                </tr>
                <tr>
                  <td style="padding: 8px 0; color: #6c757d; font-weight: bold;">Time:</td>
                  <td style="padding: 8px 0; color: #495057;">${loginTime.toLocaleString()}</td>
                </tr>
              </table>
            </div>
            
            <div style="background: #d4edda; border: 1px solid #c3e6cb; border-radius: 5px; padding: 15px; margin: 20px 0;">
              <p style="margin: 0; color: #155724;">
                <strong>Was this you?</strong> If you recognize this login, you can ignore this email. Your account remains secure.
              </p>
            </div>
            
            <div style="background: #f8d7da; border: 1px solid #f5c6cb; border-radius: 5px; padding: 15px; margin: 20px 0;">
              <p style="margin: 0 0 10px 0; color: #721c24;">
                <strong>Didn't recognize this login?</strong> Your account may have been compromised.
              </p>
              <p style="margin: 0; color: #721c24; font-size: 14px;">
                1. Change your password immediately<br>
                2. Enable two-factor authentication<br>
                3. Review your account activity<br>
                4. Remove unrecognized devices
              </p>
            </div>
            
            <div style="text-align: center; margin: 30px 0;">
              <a href="${this.configService.get('FRONTEND_URL')}/dashboard/security" 
                 style="display: inline-block; background: #007bff; color: white; padding: 15px 30px; text-decoration: none; border-radius: 5px; font-weight: bold; font-size: 16px; margin: 0 10px 10px 0;">
                Review Security Settings
              </a>
              <a href="${this.configService.get('FRONTEND_URL')}/dashboard/devices" 
                 style="display: inline-block; background: #6c757d; color: white; padding: 15px 30px; text-decoration: none; border-radius: 5px; font-weight: bold; font-size: 16px; margin: 0 10px 10px 0;">
                Manage Devices
              </a>
            </div>
            
            <hr style="border: none; border-top: 1px solid #e9ecef; margin: 30px 0;">
            
            <p style="color: #868e96; font-size: 12px; text-align: center;">
              This is an automated security notification. If you have questions, contact our support team.
            </p>
          </div>
        </body>
        </html>
      `,
    });
  }

  async sendLocationChangeNotification(
    email: string, 
    name: string, 
    deviceName: string, 
    previousLocation: string, 
    newLocation: string, 
    ipAddress: string, 
    changeTime: Date
  ) {
    await this.resend.emails.send({
      from: this.fromEmail,
      to: email,
      subject: '📍 Unusual Location Login',
      html: `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Location Change Alert</title>
        </head>
        <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
          <div style="background: linear-gradient(135deg, #e74c3c 0%, #c0392b 100%); padding: 30px; border-radius: 10px 10px 0 0; text-align: center;">
            <h1 style="color: white; margin: 0; font-size: 24px;">📍 Unusual Location Detected</h1>
          </div>
          
          <div style="background: #f8f9fa; padding: 30px; border-radius: 0 0 10px 10px; border: 1px solid #e9ecef;">
            <h2 style="color: #495057; margin-top: 0;">Hello ${name},</h2>
            
            <p style="font-size: 16px; color: #6c757d;">
              We noticed a login to your  account from a location that's different from your usual locations.
            </p>
            
            <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 4px solid #e74c3c;">
              <h3 style="margin: 0 0 15px 0; color: #495057; font-size: 18px;">Location Change Details</h3>
              <table style="width: 100%; border-collapse: collapse;">
                <tr>
                  <td style="padding: 8px 0; color: #6c757d; font-weight: bold;">Device:</td>
                  <td style="padding: 8px 0; color: #495057;">${deviceName}</td>
                </tr>
                <tr>
                  <td style="padding: 8px 0; color: #6c757d; font-weight: bold;">Previous Location:</td>
                  <td style="padding: 8px 0; color: #495057;">${previousLocation}</td>
                </tr>
                <tr>
                  <td style="padding: 8px 0; color: #6c757d; font-weight: bold;">New Location:</td>
                  <td style="padding: 8px 0; color: #495057; font-weight: bold;">${newLocation}</td>
                </tr>
                <tr>
                  <td style="padding: 8px 0; color: #6c757d; font-weight: bold;">IP Address:</td>
                  <td style="padding: 8px 0; color: #495057;">${ipAddress}</td>
                </tr>
                <tr>
                  <td style="padding: 8px 0; color: #6c757d; font-weight: bold;">Time:</td>
                  <td style="padding: 8px 0; color: #495057;">${changeTime.toLocaleString()}</td>
                </tr>
              </table>
            </div>
            
            <div style="background: #fff3cd; border: 1px solid #ffeaa7; border-radius: 5px; padding: 15px; margin: 20px 0;">
              <p style="margin: 0; color: #856404;">
                <strong>Travel or VPN?</strong> Location changes can occur when traveling or using VPN services. If you're traveling or using a VPN, this is normal.
              </p>
            </div>
            
            <div style="background: #f8d7da; border: 1px solid #f5c6cb; border-radius: 5px; padding: 15px; margin: 20px 0;">
              <p style="margin: 0 0 10px 0; color: #721c24;">
                <strong>Suspicious Activity?</strong> If you haven't traveled and aren't using a VPN, this could indicate unauthorized access.
              </p>
              <p style="margin: 0; color: #721c24; font-size: 14px;">
                Immediately: Change your password • Enable 2FA • Review all devices • Check recent activity
              </p>
            </div>
            
            <div style="text-align: center; margin: 30px 0;">
              <a href="${this.configService.get('FRONTEND_URL')}/dashboard/security" 
                 style="display: inline-block; background: #dc3545; color: white; padding: 15px 30px; text-decoration: none; border-radius: 5px; font-weight: bold; font-size: 16px; margin: 0 10px 10px 0;">
                Secure Account Now
              </a>
              <a href="${this.configService.get('FRONTEND_URL')}/dashboard/activity" 
                 style="display: inline-block; background: #6c757d; color: white; padding: 15px 30px; text-decoration: none; border-radius: 5px; font-weight: bold; font-size: 16px; margin: 0 10px 10px 0;">
                View Activity Log
              </a>
            </div>
            
            <hr style="border: none; border-top: 1px solid #e9ecef; margin: 30px 0;">
            
            <p style="color: #868e96; font-size: 12px; text-align: center;">
              This is an automated security alert. For immediate assistance, contact our security team.
            </p>
          </div>
        </body>
        </html>
      `,
    });
  }

  async sendTwoFactorCode(email: string, name: string, code: string) {
    await this.resend.emails.send({
      from: this.fromEmail,
      to: email,
      subject: 'Your 2FA Login Code',
      html: `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>2FA Login Code</title>
        </head>
        <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
          <div style="background: linear-gradient(135deg, #4CAF50 0%, #45a049 100%); padding: 30px; border-radius: 10px 10px 0 0; text-align: center;">
            <h1 style="color: white; margin: 0; font-size: 24px;">🔐 Your Login Verification Code</h1>
          </div>
          
          <div style="background: #f8f9fa; padding: 30px; border-radius: 0 0 10px 10px; border: 1px solid #e9ecef;">
            <h2 style="color: #495057; margin-top: 0;">Hello ${name},</h2>
            
            <p style="font-size: 16px; color: #6c757d;">
              Here's your two-factor authentication code:
            </p>
            
            <div style="background: white; border: 2px solid #4CAF50; border-radius: 10px; padding: 30px; margin: 30px 0; text-align: center;">
              <h1 style="font-size: 48px; margin: 0; color: #4CAF50; letter-spacing: 8px; font-family: 'Courier New', monospace;">${code}</h1>
            </div>
            
            <div style="background: #fff3cd; border: 1px solid #ffeaa7; border-radius: 5px; padding: 15px; margin: 20px 0;">
              <p style="margin: 0; color: #856404;">
                <strong>Security Notice:</strong> This code will expire in 10 minutes and can only be used once.
              </p>
            </div>
            
            <p style="color: #6c757d; font-size: 14px;">
              If you didn't request this code, someone may be trying to access your account. Please change your password immediately and enable additional security measures.
            </p>
            
            <hr style="border: none; border-top: 1px solid #e9ecef; margin: 30px 0;">
            
            <p style="color: #868e96; font-size: 12px; text-align: center;">
              Never share this code with anyone. Our staff will never ask for your 2FA code.
            </p>
          </div>
        </body>
        </html>
      `,
    });
  }

  async sendSuspiciousActivityAlert(
    email: string, 
    name: string, 
    activities: Array<{
      type: string;
      description: string;
      timestamp: Date;
      location?: string;
      ipAddress?: string;
    }>
  ) {
    const activityList = activities.map(activity => `
      <div style="background: white; border-left: 3px solid #dc3545; padding: 15px; margin: 10px 0;">
        <strong>${activity.type}</strong><br>
        <span style="color: #6c757d;">${activity.description}</span><br>
        <small style="color: #868e96;">
          ${activity.timestamp.toLocaleString()}
          ${activity.location ? ` • ${activity.location}` : ''}
          ${activity.ipAddress ? ` • ${activity.ipAddress}` : ''}
        </small>
      </div>
    `).join('');

    await this.resend.emails.send({
      from: this.fromEmail,
      to: email,
      subject: '⚠️ Suspicious Activity Detected - Immediate Action Required',
      html: `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Suspicious Activity Alert</title>
        </head>
        <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
          <div style="background: linear-gradient(135deg, #dc3545 0%, #c82333 100%); padding: 30px; border-radius: 10px 10px 0 0; text-align: center;">
            <h1 style="color: white; margin: 0; font-size: 24px;">⚠️ Suspicious Activity Detected</h1>
          </div>
          
          <div style="background: #f8f9fa; padding: 30px; border-radius: 0 0 10px 10px; border: 1px solid #e9ecef;">
            <h2 style="color: #495057; margin-top: 0;">Hello ${name},</h2>
            
            <div style="background: #f8d7da; border: 1px solid #f5c6cb; border-radius: 5px; padding: 20px; margin: 20px 0;">
              <p style="margin: 0; color: #721c24; font-weight: bold; font-size: 16px;">
                IMMEDIATE ACTION REQUIRED: We've detected suspicious activity on your  account.
              </p>
            </div>
            
            <h3 style="color: #495057; margin: 30px 0 15px 0;">Detected Activities:</h3>
            ${activityList}
            
            <div style="background: #dc3545; color: white; border-radius: 8px; padding: 20px; margin: 30px 0; text-align: center;">
              <h3 style="margin: 0 0 15px 0;">PROTECT YOUR ACCOUNT NOW</h3>
              <p style="margin: 0; font-size: 14px;">Take these steps immediately to secure your account:</p>
            </div>
            
            <ol style="color: #495057; padding-left: 20px;">
              <li style="margin: 10px 0;"><strong>Change your password</strong> - Create a strong, unique password</li>
              <li style="margin: 10px 0;"><strong>Enable 2FA</strong> - Add an extra layer of security</li>
              <li style="margin: 10px 0;"><strong>Review all devices</strong> - Remove any unrecognized devices</li>
              <li style="margin: 10px 0;"><strong>Check recent activity</strong> - Look for unauthorized actions</li>
              <li style="margin: 10px 0;"><strong>Contact support</strong> - If you need assistance</li>
            </ol>
            
            <div style="text-align: center; margin: 30px 0;">
              <a href="${this.configService.get('FRONTEND_URL')}/dashboard/security/emergency" 
                 style="display: inline-block; background: #dc3545; color: white; padding: 15px 30px; text-decoration: none; border-radius: 5px; font-weight: bold; font-size: 16px; margin: 0 10px 10px 0;">
                SECURE ACCOUNT NOW
              </a>
            </div>
            
            <hr style="border: none; border-top: 1px solid #e9ecef; margin: 30px 0;">
            
            <p style="color: #dc3545; font-size: 14px; text-align: center; font-weight: bold;">
              If you need immediate assistance, contact our emergency security line: +1 (555) 123-HELP
            </p>
          </div>
        </body>
        </html>
      `,
    });
  }

  async sendAccountSecurityReport(
    email: string,
    name: string,
    report: {
      deviceCount: number;
      trustedDevices: number;
      suspiciousAttempts: number;
      lastPasswordChange: Date;
      twoFactorEnabled: boolean;
      recentLocations: string[];
    }
  ) {
    await this.resend.emails.send({
      from: this.fromEmail,
      to: email,
      subject: 'Monthly Security Report',
      html: `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Security Report</title>
        </head>
        <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
          <div style="background: linear-gradient(135deg, #6c5ce7 0%, #5f3dc4 100%); padding: 30px; border-radius: 10px 10px 0 0; text-align: center;">
            <h1 style="color: white; margin: 0; font-size: 24px;">🔒 Your Security Report</h1>
          </div>
          
          <div style="background: #f8f9fa; padding: 30px; border-radius: 0 0 10px 10px; border: 1px solid #e9ecef;">
            <h2 style="color: #495057; margin-top: 0;">Hello ${name},</h2>
            
            <p style="font-size: 16px; color: #6c757d;">
              Here's your monthly security summary for your account:
            </p>
            
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 15px; margin: 30px 0;">
              <div style="background: white; padding: 20px; border-radius: 8px; text-align: center; border: 2px solid #e9ecef;">
                <h3 style="margin: 0; color: #007bff; font-size: 32px;">${report.deviceCount}</h3>
                <p style="margin: 5px 0 0 0; color: #6c757d; font-size: 14px;">Total Devices</p>
              </div>
              <div style="background: white; padding: 20px; border-radius: 8px; text-align: center; border: 2px solid #e9ecef;">
                <h3 style="margin: 0; color: #28a745; font-size: 32px;">${report.trustedDevices}</h3>
                <p style="margin: 5px 0 0 0; color: #6c757d; font-size: 14px;">Trusted Devices</p>
              </div>
            </div>
            
            <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0;">
              <h3 style="margin: 0 0 15px 0; color: #495057;">Security Status</h3>
              <ul style="list-style: none; padding: 0; margin: 0;">
                <li style="padding: 10px 0; border-bottom: 1px solid #e9ecef; display: flex; justify-content: space-between;">
                  <span>Two-Factor Authentication</span>
                  <span style="color: ${report.twoFactorEnabled ? '#28a745' : '#dc3545'}; font-weight: bold;">
                    ${report.twoFactorEnabled ? '✅ Enabled' : '❌ Disabled'}
                  </span>
                </li>
                <li style="padding: 10px 0; border-bottom: 1px solid #e9ecef; display: flex; justify-content: space-between;">
                  <span>Last Password Change</span>
                  <span style="color: #6c757d;">${report.lastPasswordChange.toLocaleDateString()}</span>
                </li>
                <li style="padding: 10px 0; display: flex; justify-content: space-between;">
                  <span>Suspicious Attempts</span>
                  <span style="color: ${report.suspiciousAttempts > 0 ? '#ffc107' : '#28a745'}; font-weight: bold;">
                    ${report.suspiciousAttempts}
                  </span>
                </li>
              </ul>
            </div>
            
            ${report.recentLocations.length > 0 ? `
              <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0;">
                <h3 style="margin: 0 0 15px 0; color: #495057;">Recent Login Locations</h3>
                <ul style="list-style: none; padding: 0; margin: 0;">
                  ${report.recentLocations.map(location => `
                    <li style="padding: 8px 0; color: #6c757d;">📍 ${location}</li>
                  `).join('')}
                </ul>
              </div>
            ` : ''}
            
            <div style="text-align: center; margin: 30px 0;">
              <a href="${this.configService.get('FRONTEND_URL')}/dashboard/security" 
                 style="display: inline-block; background: #6c5ce7; color: white; padding: 15px 30px; text-decoration: none; border-radius: 5px; font-weight: bold; font-size: 16px;">
                Review Full Security Settings
              </a>
            </div>
            
            <hr style="border: none; border-top: 1px solid #e9ecef; margin: 30px 0;">
            
            <p style="color: #868e96; font-size: 12px; text-align: center;">
              This report is generated automatically each month. Keep your account secure!
            </p>
          </div>
        </body>
        </html>
      `,
    });
  }
}
