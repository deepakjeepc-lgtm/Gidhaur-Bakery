# One-Pass Security Gap Fix Plan (Rules-Focused, Zero Flow Breakage)

Based on a complete line-by-line audit of `firestore.rules`, `src/`, `server.ts`, `vite.config.ts`, and `public/`, here is the exact execution plan for **Fixes 1–6** following your Absolute Rules.

---

## Code Audit Findings & Planned Actions (Fixes 1–6)

### FIX 1: Remove `"admin@swadeep.local"` & Hardcoded Admin Emails
- **Code Evidence**:
  - `firestore.rules:14-19`: `isOwnerEmail()` currently checks `request.auth.token.email == "deepakjeepc@gmail.com" || request.auth.token.email == "admin@swadeep.local"`.
  - `src/components/customerUserHelper.ts:279-283`: `isUserAdminEmail()` already checks only `clean === 'deepakjeepc@gmail.com'`.
  - `server.ts:1508`: `isVerifiedOwnerEmail` already checks only `verifiedFbUser.email === 'deepakjeepc@gmail.com'`. (`server.ts:1376-1377` only lists `'admin@gidhaurbakery.com'` and `'admin@swadeep.com'` inside `BLOCKED_LEGACY_EMAILS` to block them).
- **Planned Change (`APPLIED`)**:
  - Update `isOwnerEmail()` in `firestore.rules` to keep **only** `request.auth.token.email == "deepakjeepc@gmail.com"` (without `email_verified`, preserving Email/Password login).
  - Keep `isAdminUser()` checking `isOwnerEmail() || (isAuthenticated() && exists(.../users/$(request.auth.uid)) && get(.../users/$(request.auth.uid)).data.role == 'admin')`.
  - Include the complete old `firestore.rules` in a comment block at the top of `firestore.rules` for instant rollback.

---

### FIX 2: Lock `orders` Update to Customer-Only Fields
- **Code Evidence (All Customer/Guest Order Updates in `src/`)**:
  1. `src/components/TrackOrderPage.tsx:1234-1240` (Customer Order Cancellation Request):
     ```ts
     const orderDocRef = doc(db, 'orders', targetOrder.id);
     await updateDoc(orderDocRef, {
       cancellationRequested: true,
       cancellationStatus: 'requested',
       cancellationRequestedAt: serverTimestamp(),
       totalAmount: Number(targetOrder.totalAmount) || 0,
     }).catch(() => {});
     ```
     Fields touched: `cancellationRequested`, `cancellationStatus`, `cancellationRequestedAt`, `totalAmount` (unchanged value).
  2. `src/components/OrderSuccessModal.tsx:144-149` ("Already paid? Tap here to confirm"):
     Attempts to write `paymentStatus: 'paid'`, `paymentMethod: 'upi'`, `paidAt: serverTimestamp()`. This is already blocked by current `firestore.rules:130` (`paymentStatus` must remain unchanged) so customers cannot self-mark orders as paid.
  3. No customer rating, review, or feedback fields are written to `orders` anywhere in `src/`.
- **Planned Change (`APPLIED`)**:
  - Keep `get`, `list`, `create`, and `delete` on `/orders/{orderId}` completely unchanged.
  - Lock `allow update` on `/orders/{orderId}` so that:
    - `isStaffOrAdminUser()` remains unchanged.
    - Non-staff/non-admin updates must satisfy `request.resource.data.diff(resource.data).affectedKeys().hasOnly(['cancellationRequested', 'cancellationStatus', 'cancellationRequestedAt', 'cancellationReason', 'totalAmount', 'updatedAt'])`, AND `request.resource.data.cancellationStatus == 'requested'`, AND all existing price/status/points invariants (`totalAmount == resource.data.totalAmount`, `status == resource.data.status`, `paymentStatus` unchanged, `pointsCredited` unchanged).

---

### FIX 3: Staff Collections (`delivery_agents`, `kitchen_staff`, `preparing_staff`)
- **Code Evidence**:
  - In `src/services/staffService.ts:140-244` and `src/components/customerUserHelper.ts:433-486`, all staff accounts (`rider`, `kitchen`, `prep`) are managed as Firebase Auth users with profiles in `users/{uid}` and derived via `deriveRoleStaffFromRegisteredUsers()`.
  - Staff login (`src/components/CustomerAuthScreen.tsx:135` -> `loginCustomerAccount` in `src/components/customerUserHelper.ts:1059-1083`) signs in directly with Firebase Auth (`signInWithEmailAndPassword`) and reads `users/{uid}`.
  - Zero code paths in `src/` read or write the legacy Firestore collections `delivery_agents`, `kitchen_staff`, or `preparing_staff` while logged out (or during customer order tracking).
  - Furthermore, `src/components/customerUserHelper.ts:1203-1224` (`adminResetStaffPassword`) never writes plaintext passwords to Firestore.
- **Planned Change (`APPLIED`)**:
  - Change `allow read: if true;` to `allow read: if isStaffOrAdminUser();` on `/delivery_agents/{agentId}`, `/kitchen_staff/{staffId}`, and `/preparing_staff/{staffId}` in `firestore.rules`.

---

### FIX 4: `users` Signup (`rewardPoints` & `role`)
- **Code Evidence**:
  - **Signup Bonus & Guest Coin Migration Exist**:
    - `src/components/customerUserHelper.ts:90, 127`: `welcomeBonusCoins: 50` (configurable up to 100 in Admin Reward Settings).
    - `src/components/customerUserHelper.ts:713-740` (`fetchCustomerProfile` initial seed) and `src/components/customerUserHelper.ts:989-1028` (`registerCustomerAccount`):
      ```ts
      const welcomeCoins = rules.enabled ? Math.min(100, Math.max(0, rules.welcomeBonusCoins)) : 0;
      const guestLockedCoins = rules.enabled ? Math.max(0, Math.floor(Number(matchedGuest?.pendingRewardPoints) || 0)) : 0;
      const initialTotalCoins = userRole === 'admin'
        ? welcomeCoins + guestLockedCoins
        : Math.min(100, welcomeCoins + guestLockedCoins);
      ```
  - Setting `rewardPoints == 0` on `users` create would break customer signup whenever Welcome Bonus Coins (`welcomeBonusCoins: 50`) or Guest-to-Account coin migration is enabled.
- **Planned Decision (`SKIPPED` changing limit to 0; kept existing `<= 100` cap & strict role lock)**:
  - Per your instruction (*"If a signup bonus exists, keep the current limit and report it. Role can never be set by the user (except the owner email)"*), we keep `rewardPoints >= 0 && rewardPoints <= 100` on `users` `create`, and enforce that non-admin users can only set `role == 'user'` (unless `isOwnerEmail()`).

---

### FIX 5: `guests` and `customer_emails`
- **Code Evidence**:
  1. **`delete` check (Guest-to-Account Migration)**:
     - `src/services/customerEmailService.ts:353-375` (`removeGuestByPhone`) executes `guardedDeleteDoc(doc(db, 'guests', cleanPhone))` and is called by non-admin authenticated customers during:
       - Registration (`src/components/customerUserHelper.ts:1047`)
       - Profile load (`src/components/customerUserHelper.ts:693`)
       - Phone verification (`src/components/customerUserHelper.ts:1263`)
       - Logged-in checkout (`src/services/customerEmailService.ts:209`)
     - Changing `guests` `allow delete` to `isAdminUser()` would cause Firestore permission errors during guest-to-account migration (though wrapped in `.catch(() => {})`, it would leave stale duplicate guest records in the Admin Guest tab after a guest registers).
     - By contrast, `customer_emails` is never deleted by customer client code, so `customer_emails` `allow delete` can be tightened to `isAdminUser()`.
  2. **`guests` `update` check**:
     - During guest checkout, `recordGuestOrder` (`src/services/customerEmailService.ts:248-267`) writes:
       ```ts
       const firestorePayload: Record<string, any> = {
         id: cleanPhone,
         phone: cleanPhone,
         name: cleanName,
         address: cleanAddress,
         totalOrders: increment(1),
         lastOrderDate: now,
         updatedAt: serverTimestamp(),
       };
       if (cleanEmail) {
         firestorePayload.email = cleanEmail;
       }
       ```
     - If we restricted `guests` `update` strictly to `['name', 'email', 'address', 'updatedAt']` without `id`, `phone`, `totalOrders`, and `lastOrderDate`, repeat guest checkouts would fail their Firestore `guests/{phone}` update.
  3. **Checkout `try/catch` protection**:
     - `recordGuestOrder` (`src/services/customerEmailService.ts:247-270`) already has an internal `try/catch`, and in `src/components/CheckoutModal.tsx:438-444` we will also wrap `recordCustomerEmail(...)` in `try { ... } catch {}` with `.catch(() => {})` so a denied `guests`/`customer_emails` write can never interrupt checkout.
- **Planned Change**:
  - **`customer_emails` `delete` (`APPLIED`)**: Change `allow delete` from `isAuthenticated()` to `isAdminUser()`.
  - **`guests` `delete` (`SKIPPED`)**: Keep `allow delete: if isAuthenticated();` because guest-to-account migration (`removeGuestByPhone`) deletes `guests/{phone}` from the customer client upon signup/login.
  - **`guests` `update` (`APPLIED`)**: Restrict non-admin updates via `request.resource.data.diff(resource.data).affectedKeys().hasOnly(['id', 'phone', 'name', 'email', 'address', 'totalOrders', 'lastOrderDate', 'updatedAt'])` and ensure `pendingRewardPoints` cannot be modified or increased (`request.resource.data.get('pendingRewardPoints', 0) == resource.data.get('pendingRewardPoints', 0)`).
  - **`src/components/CheckoutModal.tsx:438-444` (`APPLIED`)**: Wrap `recordCustomerEmail(...)` in `try { ... } catch {}` and `.catch(() => {})`.

---

### FIX 6: `settings` Secret Audit (`senderEmailPassword`)
- **Code Evidence**:
  - `src/components/admin/PaymentSettings.tsx:433`: When saving settings to Firestore (`saveRestaurantSettings(updated)`), `senderEmailPassword` is masked as `'••••••••'` or `''`. The real `senderEmailPassword` is only sent in `serverSettingsPayload` to `POST /api/settings` (`PaymentSettings.tsx:438-449`).
  - `firestore.rules:141-145`: Already blocks writing any `senderEmailPassword` to `/settings/{settingId}` unless it is `''` or `'••••••••'`.
  - **Edge Case Found**: In `src/components/customerUserHelper.ts:140-147`, `saveRewardRules()` reads `getLocalRestaurantSettings()` and calls `saveRestaurantSettings(updatedSettings)`. Also, `src/services/staffService.ts:398-408` (`saveRestaurantSettings`) writes `...settings` to `doc(db, 'settings', 'restaurant')`. If an older cached setting in `localStorage` contained a non-masked `senderEmailPassword`, `saveRestaurantSettings` would attempt to write it and fail the Firestore rule.
  - **Where to check in Firebase Console**: Collection `settings` -> Document `restaurant` -> Field `senderEmailPassword` (plus `settings/staff_directory` if any legacy staff data existed).
- **Planned Change (`APPLIED`)**:
  - Keep `settings` `read` public (`allow read: if true;`) and keep the `senderEmailPassword` rule guard in `firestore.rules`.
  - In `src/services/staffService.ts:398-408` (`saveRestaurantSettings`), explicitly sanitize `senderEmailPassword: settings.senderEmailPassword ? '••••••••' : ''` before calling `guardedSetDoc(doc(db, 'settings', 'restaurant'), ...)` so no code path can ever write a raw password to Firestore `settings/restaurant`.

---

## Summary of Files to Modify Upon Approval
1. `/firestore.rules`:
   - Add full old `firestore.rules` in a top comment block for rollback.
   - Apply Fix 1 (`isOwnerEmail`), Fix 2 (`orders` update field lock), Fix 3 (`delivery_agents`, `kitchen_staff`, `preparing_staff` read locked to `isStaffOrAdminUser()`), and Fix 5 (`customer_emails` delete locked to `isAdminUser()`, `guests` update locked to allowed guest checkout fields with `pendingRewardPoints` unchanged).
   - Deploy updated rules via Firebase `DeployRules`.
2. `/src/components/CheckoutModal.tsx`:
   - Wrap `recordCustomerEmail(...)` in `try/catch` + `.catch(() => {})` (Fix 5).
3. `/src/services/staffService.ts`:
   - Sanitize `senderEmailPassword` inside `saveRestaurantSettings()` before writing to `settings/restaurant` (Fix 6).
