# 🔐 Authentication API Documentation

## Base URL
```
http://localhost:3000/api/v1
```

## Swagger Documentation
```
http://localhost:3000/api/docs
```

---

## 🔑 Authentication Endpoints

### 1. Register User
**POST** `/auth/register`

**Request Body:**
```json
{
  "email": "john.doe@example.com",
  "username": "johndoe",
  "firstName": "John",
  "lastName": "Doe", 
  "password": "SecurePassword123!"
}
```

**Response (201):**
```json
{
  "message": "Registration successful. Please check your email for verification."
}
```

**Rate Limit:** 5 requests per hour

---

### 2. Login User
**POST** `/auth/login`

**Request Body:**
```json
{
  "email": "john.doe@example.com",
  "password": "SecurePassword123!",
  "twoFactorCode": "123456", // Optional, required if 2FA enabled
  "deviceName": "iPhone 14"  // Optional
}
```

**Response (200) - Success:**
```json
{
  "user": {
    "id": "user-id",
    "email": "john.doe@example.com",
    "username": "johndoe",
    "firstName": "John",
    "lastName": "Doe",
    "role": "USER"
  },
  "tokens": {
    "accessToken": "jwt-access-token",
    "refreshToken": "refresh-token",
    "expiresIn": 900
  },
  "device": {
    "id": "device-id",
    "name": "iPhone 14",
    "type": "MOBILE_IOS"
  }
}
```

**Response (200) - 2FA Required:**
```json
{
  "requiresTwoFactor": true,
  "message": "Two-factor authentication required"
}
```

**Rate Limit:** 10 requests per 15 minutes

---

### 3. Logout User
**POST** `/auth/logout`

**Headers:**
```
Authorization: Bearer {access-token}
```

**Response (200):**
```json
{
  "message": "Logged out successfully"
}
```

---

### 4. Refresh Tokens
**POST** `/auth/refresh`

**Request Body:**
```json
{
  "refreshToken": "your-refresh-token"
}
```

**Response (200):**
```json
{
  "accessToken": "new-jwt-access-token",
  "refreshToken": "new-refresh-token",
  "expiresIn": 900
}
```

---

## 🔒 Password Management

### 5. Forgot Password
**POST** `/auth/forgot-password`

**Request Body:**
```json
{
  "email": "john.doe@example.com"
}
```

**Response (200):**
```json
{
  "message": "If the email exists, a reset link has been sent"
}
```

**Rate Limit:** 3 requests per hour

---

### 6. Reset Password
**POST** `/auth/reset-password`

**Request Body:**
```json
{
  "token": "reset-token-from-email",
  "password": "NewSecurePassword123!"
}
```

**Response (200):**
```json
{
  "message": "Password reset successfully"
}
```

---

## 📧 Email Verification

### 7. Verify Email
**POST** `/auth/verify-email`

**Request Body:**
```json
{
  "token": "verification-token-from-email"
}
```

**Response (200):**
```json
{
  "message": "Email verified successfully"
}
```

---

## 🔐 Two-Factor Authentication

### 8. Setup 2FA
**POST** `/auth/2fa/setup`

**Headers:**
```
Authorization: Bearer {access-token}
```

**Response (200):**
```json
{
  "secret": "2FA-secret-key",
  "qrCode": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA...",
  "backupCodes": [
    "1234-5678",
    "2345-6789",
    "3456-7890",
    "4567-8901",
    "5678-9012",
    "6789-0123",
    "7890-1234",
    "8901-2345"
  ],
  "message": "Scan QR code and verify with authenticator app to enable 2FA"
}
```

---

### 9. Verify 2FA
**POST** `/auth/2fa/verify`

**Headers:**
```
Authorization: Bearer {access-token}
```

**Request Body:**
```json
{
  "token": "123456"
}
```

**Response (200):**
```json
{
  "message": "2FA enabled successfully"
}
```

---

### 10. Disable 2FA
**POST** `/auth/2fa/disable`

**Headers:**
```
Authorization: Bearer {access-token}
```

**Request Body:**
```json
{
  "password": "YourCurrentPassword123!"
}
```

**Response (200):**
```json
{
  "message": "2FA disabled successfully"
}
```

---

## 👤 User Profile

### 11. Get Current User
**GET** `/auth/me`

**Headers:**
```
Authorization: Bearer {access-token}
```

**Response (200):**
```json
{
  "id": "user-id",
  "email": "john.doe@example.com",
  "username": "johndoe",
  "firstName": "John",
  "lastName": "Doe",
  "role": "USER",
  "status": "ACTIVE",
  "emailVerified": true,
  "twoFactorEnabled": false
}
```

---

## 📱 Device Management

### 12. Get User Devices
**GET** `/auth/devices`

**Headers:**
```
Authorization: Bearer {access-token}
```

**Response (200):**
```json
[
  {
    "id": "device-id-1",
    "deviceId": "unique-device-hash",
    "name": "iPhone 14",
    "type": "MOBILE_IOS",
    "status": "ACTIVE",
    "userAgent": "Mozilla/5.0...",
    "ipAddress": "192.168.1.100",
    "lastSeenAt": "2024-01-15T10:30:00Z",
    "isCurrentDevice": true,
    "sessions": [
      {
        "id": "session-id",
        "expiresAt": "2024-01-16T10:30:00Z",
        "createdAt": "2024-01-15T10:30:00Z"
      }
    ]
  }
]
```

---

### 13. Remove Device
**POST** `/auth/devices/{deviceId}/remove`

**Headers:**
```
Authorization: Bearer {access-token}
```

**Response (200):**
```json
{
  "message": "Device removed successfully"
}
```

---

## ❌ Error Responses

### Common Error Codes

**400 Bad Request:**
```json
{
  "statusCode": 400,
  "message": "Invalid input data",
  "error": "Bad Request"
}
```

**401 Unauthorized:**
```json
{
  "statusCode": 401,
  "message": "Invalid credentials",
  "error": "Unauthorized"
}
```

**409 Conflict:**
```json
{
  "statusCode": 409,
  "message": "Email already registered",
  "error": "Conflict"
}
```

**429 Too Many Requests:**
```json
{
  "statusCode": 429,
  "message": "Too many requests",
  "error": "Too Many Requests"
}
```

---

## 🔒 Security Features

### Rate Limiting
- **Registration**: 5 requests/hour per IP
- **Login**: 10 requests/15 minutes per IP
- **Password Reset**: 3 requests/hour per IP
- **Email Verification**: 5 requests/hour per IP

### Account Security
- **Password Requirements**: Minimum 8 characters
- **Account Lockout**: 5 failed attempts = 30 minute lockout
- **JWT Expiry**: 15 minutes (configurable)
- **Refresh Token Expiry**: 7 days
- **Session Timeout**: 24 hours

### Device Tracking
- Unique device fingerprinting
- Session management per device
- Remote device removal capability
- Login notifications (future feature)

---

## 🧪 Testing Examples

### Using curl

```bash
# Register
curl -X POST "http://localhost:3000/api/v1/auth/register" \
  -H "Content-Type: application/json" \
  -d '{
    "email": "test@example.com",
    "username": "testuser",
    "firstName": "Test", 
    "lastName": "User",
    "password": "SecurePass123!"
  }'

# Login
curl -X POST "http://localhost:3000/api/v1/auth/login" \
  -H "Content-Type: application/json" \
  -d '{
    "email": "test@example.com",
    "password": "SecurePass123!"
  }'

# Get profile (replace TOKEN)
curl -X GET "http://localhost:3000/api/v1/auth/me" \
  -H "Authorization: Bearer YOUR_JWT_TOKEN"
```

### Using JavaScript/Fetch

```javascript
// Login function
async function login(email, password) {
  const response = await fetch('/api/v1/auth/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, password }),
  });
  
  if (!response.ok) {
    throw new Error('Login failed');
  }
  
  return response.json();
}

// Authenticated request
async function getProfile(accessToken) {
  const response = await fetch('/api/v1/auth/me', {
    headers: {
      'Authorization': `Bearer ${accessToken}`,
    },
  });
  
  return response.json();
}
```

---

## 📋 Quick Setup Checklist

- [ ] Install dependencies: `npm install`
- [ ] Setup PostgreSQL database
- [ ] Copy `.env.example` to `.env`
- [ ] Generate JWT secret: `node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"`
- [ ] Run migrations: `npx prisma migrate dev`
- [ ] Start application: `npm run start:dev`
- [ ] Visit Swagger docs: http://localhost:3000/api/docs
- [ ] Test registration endpoint
- [ ] Test login endpoint
- [ ] Setup 2FA flow

**🎉 Your authentication service is ready to use!**