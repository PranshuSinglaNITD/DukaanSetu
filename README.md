# 🌾 DukaanSetu (B2B Agricultural Supply Chain Platform)

![React Native](https://img.shields.io/badge/React_Native-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)
![Expo](https://img.shields.io/badge/Expo-1B1F23?style=for-the-badge&logo=expo&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-316192?style=for-the-badge&logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-DC382D?style=for-the-badge&logo=redis&logoColor=white)
![Socket.io](https://img.shields.io/badge/Socket.io-010101?style=for-the-badge&logo=socketdotio&logoColor=white)

DukaanSetu is a comprehensive B2B marketplace application designed to bridge the gap between farmers, local merchants, and bulk buyers. It features real-time price negotiations, secure chat, live shipment tracking, and a built-in digital ledger (Khata) system.

**📱 Live APK Download:** [Download via Expo EAS](https://expo.dev/accounts/pranshu1234/projects/b2b-frontend/builds/3c61d05b-e4db-4711-9737-27419d1babda)

---

## ✨ Key Features

- **🤝 Real-Time Negotiation Engine:** Buyers and sellers can counter-offer on product batches. Backed by Upstash Redis for instant cache invalidation and UI updates.
- **💬 Secure B2B Chat:** Dedicated chat rooms for negotiated deals, powered by Socket.io and securely authenticated via JWT.
- **📍 Live Shipment Tracking:** Buyers can watch their deliveries arrive in real-time as drivers broadcast GPS coordinates via WebSockets.
- **📒 Digital Khata (Ledger):** Built-in credit system allowing buyers to pay partial upfront amounts (UPI/Cash) and track remaining *Udhaar* (balance).
- **🧠 AI-Powered Insights:** Integrated Langchain modules for market analysis and automated demand forecasting.
- **🛡️ Enterprise-Grade Security:** Rate limiting, Helmet.js headers, bcrypt password hashing, and strict WebSocket handshake authentication.

---

## 🏗️ Tech Stack

**Frontend (Mobile App)**
- React Native & Expo
- Expo SecureStore (Auth Management)
- Socket.io-client (Real-time events)

**Backend (REST API & WebSocket Server)**
- Node.js & Express.js
- Prisma ORM
- PostgreSQL (Hosted on Neon.tech)
- Redis (Hosted on Upstash)
- Socket.io (Bi-directional communication)
- JSON Web Tokens (JWT)

---

## 🚀 Local Development Setup

### Prerequisites
- Node.js (v18+)
- Expo CLI (`npm install -g expo-cli`)
- EAS CLI (`npm install -g eas-cli`)

### 1. Clone the Repository

```bash
git clone https://github.com/PranshuSinglaNITD/DukaanSetu.git
cd DukaanSetu
```

### 2. Backend Setup

Navigate to the backend directory and install dependencies:

```bash
cd backend
npm install
```

Create a `.env` file in the backend directory and add the following:

```env
PORT=3000
DATABASE_URL="postgresql://<user>:<password>@<host>.neon.tech/neondb?sslmode=verify-full"
REDIS_URL="rediss://default:<password>@<host>.upstash.io:6379"
JWT_SECRET="your_super_secret_key"
```

Initialize the database and start the server:

```bash
npx prisma generate
npx prisma db push
npm run dev
```

### 3. Frontend Setup

Navigate to the frontend directory:

```bash
cd ../frontend
npm install --legacy-peer-deps
```

Update the configuration to point to your local IP or production server:
- `utils/socketClient.ts` → Update `SOCKET_URL`
- `api/client.ts` → Update `API_BASE_URL`

Start the Expo development server:

```bash
npx expo start
```

---

## ☁️ Deployment Architecture

- **Backend:** Deployed on Render as a long-running Node.js Web Service to support persistent WebSocket connections.
- **Database:** Serverless PostgreSQL via Neon.tech.
- **Caching:** Serverless Redis via Upstash.
- **Frontend:** Compiled into standalone Android APKs using Expo Application Services (EAS) Cloud Builds.

---

## 📂 Core Project Structure

```
DukaanSetu/
├── backend/
│   ├── cron/                  # Automated background jobs (e.g., demand workers)
│   ├── modules/               # Domain-driven feature modules (auth, chat, negotiation)
│   ├── utils/                 # Database, Redis, and Notification singletons
│   ├── prisma/                # Database schema and migrations
│   └── app.js                 # Unified Express HTTP & Socket.io server bootstrapper
└── frontend/
    ├── api/                   # Axios interceptors and REST client
    ├── context/               # Global state (Auth, Cart)
    ├── screens/               # React Native UI Screens (Inbox, Chat, Product Details)
    └── utils/                 # Frontend helpers (SocketClient instance)
```

---

## 🤝 Contributing

Contributions, issues, and feature requests are welcome! Feel free to check the issues page.