# FSR WhatsApp Sender

Multi-number WhatsApp inbox (Meta Cloud API). Node.js + Express + MySQL + Socket.io, React (Vite).

## Setup

### 1. Server
```bash
cd server
cp .env.example .env      # values bharo (neeche dekho)
npm install
npm run migrate           # database + tables bana deta hai
npm run dev               # http://localhost:4000
```
`.env` me zaroori:
- `DB_*` MySQL ki details
- `JWT_SECRET` aur `ENCRYPTION_KEY` -> `openssl rand -hex 32` se bana lo (ENCRYPTION_KEY 64 hex chars)
- `ADMIN_EMAIL`, `ADMIN_PASSWORD` -> pehli baar start par admin ban jayega
- `META_APP_SECRET` -> Meta App > Settings > Basic > App secret
- `WEBHOOK_VERIFY_TOKEN` -> koi bhi string, wahi Meta me daalni hai

### 2. Client
```bash
cd client
npm install
npm run dev               # http://localhost:5173  (API ko proxy karta hai)
```
Production: `npm run build` karo, phir server khud `client/dist` serve karega.

### 3. Meta webhook (sabse zaroori)
Meta App > WhatsApp > Configuration:
- Callback URL: `https://<tumhara-domain>/webhook` (HTTPS zaroori, local test ke liye ngrok)
- Verify token: `.env` wala `WEBHOOK_VERIFY_TOKEN`
- Webhook fields me **messages** subscribe karo

Agar abhi kisi aur software ka webhook laga hai to wo replace ho jayega.

### 4. Numbers add karo
Login > Numbers > "Naya number add karo". Har number ke liye Label, Phone Number ID,
WABA ID aur System User Access Token (permanent) daalo. Add karte hi Meta se number verify
hota hai aur WABA webhook ke liye subscribe ho jata hai. Teeno numbers ek hi webhook URL use karte hain.

## Kaise kaam karta hai
- Upar switcher se number badlo -> inbox, chats aur unread us number ke ho jate hain.
- Reply hamesha usi number se jata hai jiske inbox me chat khuli hai.
- 24 ghante ke andar free text/media reply. Uske baad sirf approved template.
- Reply nahi dikh rahe? Numbers page > Webhook logs dekho. Kuch nahi aaya = Meta me webhook set nahi.

## Pages
- **Inbox** - number switcher, live chats, reply (text/media), quote-reply, assign, quick replies (`/shortcut`), template bhejna.
- **Contacts** - add/edit/delete, tags, notes, CSV import (`phone,name,email,tags`), opt-out, "Message" button.
- **Templates** - Meta se sync, naya template Meta approval ke liye bhejna, delete.
- **Broadcasts** - approved template + audience (sab / tags) + variables (naam/phone/email/fixed) + schedule. Pause, resume, cancel, failed dobara bhejo, delivered/read tracking.
- **Numbers** - 3 (ya zyada) numbers ki alag settings, webhook setup info aur webhook logs.
- **Settings** - quick replies, tags, team (admin/agent).

## Dhyan rakhne wali baatein
- Client "STOP" likhe to wo automatically broadcast list se hat jata hai (opted out).
- Broadcast server ke andar chalta hai (~5 msg/sec). Server band hua to rukega aur chalu hone par aage badhega.
- Template header me image/video/document ho to bhejte waqt uska public URL dena padta hai.
- Template me sirf `{{1}}`, `{{2}}` jaise number wale variables supported hain.
- Purane install par `npm run migrate` dobara chala do, naye tables/columns jud jayenge.
