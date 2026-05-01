# 🔐 NestJS Authentication Service

Complete, production-ready authentication service built with NestJS, featuring JWT tokens, 2FA, device management, and comprehensive security measures.

## ✨ Features

- 🔑 **JWT Authentication** - Secure token-based authentication
- 📱 **Two-Factor Authentication (2FA)** - TOTP with QR codes and backup codes
- 🖥️ **Device Management** - Track and manage user devices
- 🔒 **Account Security** - Login attempt limits, account locking
- 📧 **Email Verification** - Secure email confirmation workflow
- 🔄 **Token Refresh** - Automatic token rotation for security
- 🛡️ **Rate Limiting** - Protection against brute force attacks
- 📊 **Audit Logging** - Track all authentication events
- 📚 **Swagger Documentation** - Complete API documentation
- 🐳 **Docker Ready** - Easy deployment with Docker

## 🚀 Quick Start

### Prerequisites

- Node.js 18+
- PostgreSQL 14+
- npm or yarn

### Installation

1. **Clone and install dependencies**

```bash
git clone <your-repo>
cd nestjs-auth-service
npm install
```

2. **Setup database**

```bash
# Create PostgreSQL database
createdb myauth_db

# Copy environment file
cp .env.example .env

# Edit .env with your database credentials
DATABASE_URL="postgresql://username:password@localhost:5432/myauth_db"
JWT_SECRET="generate-a-secure-random-string-64-chars"
```

3. **Generate JWT Secret**

```bash
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
```

4. **Setup Prisma**

```bash
npx prisma generate
npx prisma migrate dev --name init
```

5. **Start the application**

```bash
# Development
npm run start:dev

# Production
npm run build
npm run start:prod
```

The API will be available at:

- **API**: http://localhost:3000/api/v1
- **Swagger Docs**: http://localhost:3000/api/docs

## 📋 API Endpoints

### Authentication

- `POST /api/v1/auth/register` - Register new user
- `POST /api/v1/auth/login` - User login
- `POST /api/v1/auth/logout` - User logout
- `POST /api/v1/auth/refresh` - Refresh access token

### Password Management

- `POST /api/v1/auth/forgot-password` - Request password reset
- `POST /api/v1/auth/reset-password` - Reset password with token

### Email Verification

- `POST /api/v1/auth/verify-email` - Verify email address

### Two-Factor Authentication

- `POST /api/v1/auth/2fa/setup` - Setup 2FA (get QR code)
- `POST /api/v1/auth/2fa/verify` - Verify and enable 2FA
- `POST /api/v1/auth/2fa/disable` - Disable 2FA

### User Profile

- `GET /api/v1/auth/me` - Get current user profile

### Device Management

- `GET /api/v1/auth/devices` - Get user devices
- `POST /api/v1/auth/devices/:id/remove` - Remove device

## 🔧 Configuration

### Environment Variables

```bash
# Application
NODE_ENV=development
PORT=3000
APP_NAME="MyAuth API"

# Database
DATABASE_URL="postgresql://username:password@localhost:5432/myauth_db"

# JWT
JWT_SECRET="your-64-character-secret-key"
JWT_EXPIRES_IN="15m"

# CORS
FRONTEND_URL="http://localhost:3000"
```

### Security Settings

- **Password Requirements**: Minimum 8 characters
- **JWT Expiry**: 15 minutes (configurable)
- **Refresh Token Expiry**: 7 days
- **Login Attempts**: 5 attempts before 30-minute lockout
- **Rate Limiting**: Configured per endpoint

## 🔒 Security Features

### Rate Limiting

- **Registration**: 5 attempts per hour
- **Login**: 10 attempts per 15 minutes
- **Password Reset**: 3 attempts per hour

### Account Protection

- Password hashing with bcrypt (12 rounds)
- Account lockout after failed attempts
- Session management with device tracking
- Refresh token rotation

### 2FA Security

- TOTP-based (compatible with Google Authenticator, Authy)
- 8 backup codes for recovery
- QR code generation for easy setup

## 📱 Frontend Integration

### Login Flow

```typescript
// 1. Login
const loginResponse = await fetch('/api/v1/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    email: 'user@example.com',
    password: 'password123',
    deviceName: 'iPhone 14'
  })
});

// 2. Handle 2FA if required
if (loginResponse.requiresTwoFactor) {
  const twoFactorResponse = await fetch('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'user@example.com', 
      password: 'password123',
      twoFactorCode: '123456'
    })
  });
}

// 3. Store tokens
const { accessToken, refreshToken } = loginResponse;
localStorage.setItem('accessToken', accessToken);
localStorage.setItem('refreshToken', refreshToken);
```

### API Requests with Auth

```typescript
// Add to request headers
const response = await fetch('/api/v1/protected-endpoint', {
  headers: {
    'Authorization': `Bearer ${accessToken}`,
    'Content-Type': 'application/json'
  }
});

// Handle token refresh
if (response.status === 401) {
  const newTokens = await refreshAccessToken();
  // Retry request with new token
}
```

## 🧪 Testing

### Manual Testing with curl

```bash
# Register
curl -X POST http://localhost:3000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{
    "email": "test@example.com",
    "username": "testuser", 
    "firstName": "Test",
    "lastName": "User",
    "password": "SecurePass123!"
  }'

# Login
curl -X POST http://localhost:3000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{
    "email": "test@example.com",
    "password": "SecurePass123!"
  }'

# Get profile (replace TOKEN)
curl -X GET http://localhost:3000/api/v1/auth/me \
  -H "Authorization: Bearer YOUR_JWT_TOKEN"
```

## 🐳 Docker Deployment

```dockerfile
# Dockerfile
FROM node:18-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production
COPY . .
RUN npm run build
EXPOSE 3000
CMD ["npm", "run", "start:prod"]
```

```yaml
# docker-compose.yml
version: '3.8'
services:
  app:
    build: .
    ports:
      - "3000:3000"
    environment:
      - DATABASE_URL=postgresql://postgres:password@db:5432/myauth
      - JWT_SECRET=your-secret-key
    depends_on:
      - db
  
  db:
    image: postgres:14-alpine
    environment:
      - POSTGRES_DB=myauth
      - POSTGRES_PASSWORD=password
    volumes:
      - postgres_data:/var/lib/postgresql/data

volumes:
  postgres_data:
```

## 📖 API Documentation

Visit `/api/docs` when the application is running to see the complete Swagger documentation with:

- Interactive API testing
- Request/response schemas
- Authentication examples
- Error code documentation

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Add tests if applicable
5. Submit a pull request

## 📄 License

This project is licensed under the MIT License.

## 🆘 Support

For questions or issues:

- Check the [API documentation](http://localhost:3000/api/docs)
- Review this README
- Open an issue on GitHub

---

**Built with ❤️ using NestJS, Prisma, and TypeScript**
