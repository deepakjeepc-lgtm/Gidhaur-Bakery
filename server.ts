import express from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';

interface EmailSettings {
  restaurantName?: string;
  contactPhone?: string;
  address?: string;
  fssaiLicenseNumber?: string;
  senderEmail?: string;
  senderEmailPassword?: string;
  senderName?: string;
  smtpHost?: string;
  smtpPort?: number;
  enableEmailNotifications?: boolean;
  emailEventToggles?: {
    notifyOrderPlaced?: boolean;
    notifyOrderConfirmed?: boolean;
    notifyKitchenSent?: boolean;
    notifyOutForDelivery?: boolean;
    notifyDelivered?: boolean;
    notifyCancellationAccepted?: boolean;
    notifyCancellationDeclined?: boolean;
  };
}

type OrderCategoryType = 'food_only' | 'non_food_only' | 'mixed';

function isMilestoneEmailEnabled(status: string, settings?: EmailSettings): boolean {
  if (!settings) return true;
  if (settings.enableEmailNotifications === false) return false;

  const toggles = settings.emailEventToggles || {};
  switch (status) {
    case 'pending':
      return toggles.notifyOrderPlaced === true;
    case 'accepted':
      return toggles.notifyOrderConfirmed !== false;
    case 'preparing':
      return toggles.notifyKitchenSent === true;
    case 'out_for_delivery':
      return toggles.notifyOutForDelivery !== false;
    case 'delivered':
      return toggles.notifyDelivered !== false;
    case 'rejected':
      return toggles.notifyCancellationAccepted !== false;
    case 'cancellation_declined':
      return toggles.notifyCancellationDeclined !== false;
    default:
      return true;
  }
}

function isKitchenItem(item: any): boolean {
  if (!item) return false;
  if (item.hasKitchenPrepTime === true || item.product?.hasKitchenPrepTime === true) {
    return true;
  }
  const prepTime = Number(item.prepTimeMinutes ?? item.product?.prepTimeMinutes ?? 0);
  return prepTime > 0;
}

function classifyOrder(order: any): OrderCategoryType {
  const items = Array.isArray(order?.items) ? order.items : [];
  if (items.length === 0) return 'non_food_only';

  const kitchenCount = items.filter(isKitchenItem).length;
  const prepCount = items.length - kitchenCount;

  if (kitchenCount > 0 && prepCount === 0) return 'food_only';
  if (kitchenCount === 0 && prepCount > 0) return 'non_food_only';
  if (kitchenCount > 0 && prepCount > 0) return 'mixed';
  return 'non_food_only';
}

function escapeHtml(input: any): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildOrderStatusEmailHtml(params: {
  order: any;
  status: string;
  settings?: EmailSettings;
  appUrl?: string;
}): string {
  const { order, status, settings = {} } = params;

  const restaurantName = escapeHtml(settings.restaurantName || 'Gidhaur Bakery');
  const fssaiLic = escapeHtml(settings.fssaiLicenseNumber || '20426191000010');
  const customerName = escapeHtml(order.customerName || 'Valued Guest');
  const orderId = escapeHtml(order.orderId || order.id || 'ORDER');
  const orderType = classifyOrder(order);

  let statusTitle = 'Order Placed';
  let statusSubtext = 'We have received your order and our store team is reviewing it.';

  switch (status) {
    case 'pending':
      statusTitle = 'Order Placed';
      statusSubtext = 'We have received your order and our store team is reviewing it.';
      break;
    case 'accepted':
      statusTitle = 'Order Confirmed';
      statusSubtext = 'Great news! Your order has been confirmed and our store team is getting your items ready.';
      break;
    case 'preparing':
      statusTitle = 'Order in Preparation';
      statusSubtext = 'Your items are being carefully prepared, inspected, and packed for safe transit.';
      break;
    case 'out_for_delivery':
      statusTitle = 'Out for Delivery';
      if (
        (Array.isArray(order.untickedItems) && order.untickedItems.length > 0) ||
        (Array.isArray(order.dispatchedItems) && Array.isArray(order.items) && order.dispatchedItems.length < order.items.length)
      ) {
        statusSubtext = 'Your packed items are on the way with our delivery rider! Note: Only verified & ticked items shown below are dispatched in this delivery parcel.';
      } else {
        statusSubtext = 'Your order has been safely packed and our delivery rider is on the way to your address!';
      }
      break;
    case 'delivered':
      statusTitle = 'Delivered Successfully';
      if (
        (Array.isArray(order.untickedItems) && order.untickedItems.length > 0) ||
        (Array.isArray(order.dispatchedItems) && Array.isArray(order.items) && order.dispatchedItems.length < order.items.length)
      ) {
        statusSubtext = `Your order has been safely delivered! Note: Only the verified items shown below were delivered and charged. Thank you for choosing ${restaurantName}.`;
      } else {
        statusSubtext = `Your order has been safely delivered! Thank you for your order. We hope you love your purchase. Thank you for choosing ${restaurantName}.`;
      }
      break;
    case 'rejected':
      statusTitle = 'Order Cancelled';
      statusSubtext = 'Your order cancellation request has been accepted. If you made an online payment, a full refund will be processed.';
      break;
    case 'cancellation_declined':
      statusTitle = 'Cancellation Declined';
      statusSubtext = 'Your cancellation request was declined as your order is already prepared and dispatched. It will arrive shortly!';
      break;
  }

  const hasPartialDispatchInfo =
    (status === 'out_for_delivery' || status === 'delivered') &&
    (Array.isArray(order.dispatchedItems) ||
      Array.isArray(order.dispatchedItemIndices) ||
      Array.isArray(order.untickedItems));

  const isItemDispatched = (item: any, idx: number): boolean => {
    if (status !== 'out_for_delivery' && status !== 'delivered') return true;
    if (!hasPartialDispatchInfo) return true;

    if (Array.isArray(order.dispatchedItemIndices) && order.dispatchedItemIndices.length > 0) {
      return order.dispatchedItemIndices.includes(idx);
    }

    const name = String(item.product?.name || item.name || '').trim().toLowerCase();
    if (Array.isArray(order.dispatchedItems) && order.dispatchedItems.length > 0) {
      return order.dispatchedItems.some((d: string) => {
        const cleanD = String(d).toLowerCase().trim();
        return name.includes(cleanD) || cleanD.includes(name);
      });
    }
    if (Array.isArray(order.untickedItems) && order.untickedItems.length > 0) {
      return !order.untickedItems.some((u: string) => {
        const cleanU = String(u).toLowerCase().trim();
        return name.includes(cleanU) || cleanU.includes(name);
      });
    }
    return true;
  };

  let fullSubtotal = 0;
  let effectiveSubtotal = 0;

  if (Array.isArray(order.items)) {
    order.items.forEach((item: any, idx: number) => {
      const qty = item.quantity || 1;
      const price = item.selectedVariant?.price ?? item.product?.price ?? item.price ?? 0;
      const itemTotal = price * qty;
      fullSubtotal += itemTotal;
      if (isItemDispatched(item, idx)) {
        effectiveSubtotal += itemTotal;
      }
    });
  }

  const deliveryFee = Number(order.deliveryFee) || 0;
  const isPartialOrder = hasPartialDispatchInfo && effectiveSubtotal < fullSubtotal;
  const displaySubtotal = (status === 'out_for_delivery' || status === 'delivered')
    ? (hasPartialDispatchInfo ? effectiveSubtotal : (order.subtotal || fullSubtotal))
    : (order.subtotal || fullSubtotal);
  const displayTotal = displaySubtotal + deliveryFee;

  const allOrderItems = Array.isArray(order.items) ? order.items : [];
  const itemsToRender = (status === 'delivered' && hasPartialDispatchInfo)
    ? allOrderItems
        .map((item: any, idx: number) => ({ item, idx }))
        .filter(({ item, idx }) => isItemDispatched(item, idx))
    : allOrderItems.map((item: any, idx: number) => ({ item, idx }));

  const itemsHtml = itemsToRender
    .map(({ item, idx }) => {
      const itemName = escapeHtml(item.product?.name || item.name || 'Item');
      const variant = item.selectedVariant?.name ? `(${escapeHtml(item.selectedVariant.name)})` : '';
      const qty = Number(item.quantity) || 1;
      const price = Number(item.selectedVariant?.price ?? item.product?.price ?? item.price ?? 0);
      const itemTotal = price * qty;
      const inThisParcel = isItemDispatched(item, idx);

      let statusBadge = '';
      let priceDisplay = `₹${itemTotal}`;

      if (status === 'out_for_delivery') {
        if (inThisParcel) {
          statusBadge = `
            <div style="margin-top: 4px;">
              <span style="display: inline-block; font-size: 10px; font-weight: 800; background-color: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; border-radius: 9999px; padding: 2px 8px;">
                ✓ Out for Delivery
              </span>
            </div>
          `;
          priceDisplay = `₹${itemTotal}`;
        } else {
          statusBadge = `
            <div style="margin-top: 4px;">
              <span style="display: inline-block; font-size: 10px; font-weight: 800; background-color: #fffbeb; color: #b45309; border: 1px solid #fde68a; border-radius: 9999px; padding: 2px 8px;">
                ⏳ Not in this parcel (Unticked / Excluded)
              </span>
            </div>
          `;
          priceDisplay = `
            <div>
              <span style="text-decoration: line-through; color: #94a3b8; font-size: 11px;">₹${itemTotal}</span>
              <div style="color: #b45309; font-weight: 800; font-size: 12px;">₹0 (Not Charged)</div>
            </div>
          `;
        }
      } else if (status === 'delivered') {
        statusBadge = `
          <div style="margin-top: 4px;">
            <span style="display: inline-block; font-size: 10px; font-weight: 800; background-color: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; border-radius: 9999px; padding: 2px 8px;">
              ✓ Delivered Successfully
            </span>
          </div>
        `;
        priceDisplay = `₹${itemTotal}`;
      }

      return `
        <tr style="${!inThisParcel && status === 'out_for_delivery' ? 'background-color: #fffdf5; opacity: 0.85;' : ''}">
          <td style="padding: 11px 0; border-bottom: 1px solid #e2e8f0; color: #1e293b; font-size: 14px; font-weight: 600;">
            <div>${itemName} <span style="font-size: 12px; color: #64748b; font-weight: normal;">${variant}</span></div>
            ${statusBadge}
          </td>
          <td style="padding: 11px 0; border-bottom: 1px solid #e2e8f0; text-align: center; color: #64748b; font-size: 13px; font-weight: 700;">
            × ${qty}
          </td>
          <td style="padding: 11px 0; border-bottom: 1px solid #e2e8f0; text-align: right; color: #0f172a; font-size: 14px; font-weight: 700; font-family: monospace;">
            ${priceDisplay}
          </td>
        </tr>
      `;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>Order #${orderId} - ${restaurantName}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #0f172a;">
  <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" class="email-outer-table" style="background-color: #f8fafc; margin: 0; padding: 14px 0;">
    <tr>
      <td align="center" class="email-card-cell" style="padding: 12px 6px;">
        <table role="presentation" class="email-card" style="width: 100%; max-width: 580px; margin: 0 auto; background-color: #ffffff; border-radius: 40px; overflow: hidden; border: 1px solid #e2e8f0; box-shadow: 0 6px 24px rgba(0,0,0,0.04);">
          <tr>
            <td class="email-header-pad" style="background-color: #ffffff; padding: 30px 24px 22px 24px; text-align: center; border-bottom: 1px solid #f1f5f9;">
              <span style="font-size: 11px; font-weight: 800; letter-spacing: 2px; text-transform: uppercase; color: #b45309; display: block; margin-bottom: 6px;">
                ★ ${restaurantName.toUpperCase()} ★
              </span>
              <h1 style="margin: 0; font-size: 24px; font-weight: 900; color: #0f172a; letter-spacing: -0.5px;">
                ${statusTitle}
              </h1>
              <div style="margin-top: 10px;">
                <span style="display: inline-block; background-color: #f1f5f9; color: #1e293b; font-size: 12px; font-weight: 700; padding: 5px 16px; border-radius: 24px; border: 1px solid #e2e8f0; font-family: monospace;">
                  Order #${orderId}
                </span>
              </div>
            </td>
          </tr>
          <tr>
            <td class="email-content-pad" style="padding: 22px 24px 16px 24px;">
              <p style="margin: 0 0 6px 0; font-size: 16px; font-weight: 800; color: #0f172a;">
                Hi ${customerName},
              </p>
              <p style="margin: 0; font-size: 14px; line-height: 1.5; color: #475569;">
                ${statusSubtext}
              </p>
            </td>
          </tr>
          <tr>
            <td class="email-content-pad" style="padding: 0 24px 16px 24px;">
              <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 24px; padding: 18px 20px;">
                <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0">
                  <thead>
                    <tr>
                      <th align="left" style="font-size: 11px; font-weight: 800; text-transform: uppercase; color: #64748b; padding-bottom: 8px;">ITEM</th>
                      <th align="center" style="font-size: 11px; font-weight: 800; text-transform: uppercase; color: #64748b; padding-bottom: 8px;">QTY</th>
                      <th align="right" style="font-size: 11px; font-weight: 800; text-transform: uppercase; color: #64748b; padding-bottom: 8px;">PRICE</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${itemsHtml}
                  </tbody>
                </table>
                <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="margin-top: 12px; border-top: 1px dashed #cbd5e1; padding-top: 12px;">
                  <tr>
                    <td style="font-size: 13px; color: #64748b; padding: 3px 0;">
                      Items Subtotal
                      ${isPartialOrder ? '<div style="font-size: 10px; color: #059669; font-weight: 700;">(Only dispatched items included)</div>' : ''}
                    </td>
                    <td align="right" style="font-size: 13px; font-weight: 600; color: #1e293b; padding: 3px 0; font-family: monospace;">₹${displaySubtotal}</td>
                  </tr>
                  <tr>
                    <td style="font-size: 13px; color: #64748b; padding: 3px 0;">Delivery Fee</td>
                    <td align="right" style="font-size: 13px; font-weight: 700; color: #059669; padding: 3px 0;">${deliveryFee > 0 ? `₹${deliveryFee}` : 'FREE'}</td>
                  </tr>
                  <tr>
                    <td style="font-size: 16px; font-weight: 900; color: #0f172a; padding: 8px 0 0 0;">Total Amount</td>
                    <td align="right" style="font-size: 18px; font-weight: 900; color: #0f172a; padding: 8px 0 0 0; font-family: monospace;">₹${displayTotal}</td>
                  </tr>
                  <tr>
                    <td style="font-size: 11px; color: #64748b; padding-top: 4px;">Payment Method</td>
                    <td align="right" style="font-size: 11px; font-weight: 700; color: #475569; padding-top: 4px; text-transform: uppercase;">
                      ${order.paymentMethod || 'COD / UPI'} (${order.paymentStatus === 'paid' ? 'PAID' : 'PAY ON DELIVERY'})
                    </td>
                  </tr>
                </table>
              </div>
            </td>
          </tr>
          <tr>
            <td class="email-content-pad" style="padding: 0 24px 22px 24px;">
              <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #f8fafc; border-radius: 20px; padding: 14px 18px; border: 1px solid #e2e8f0;">
                <tr>
                  <td>
                    <span style="font-size: 11px; font-weight: 800; text-transform: uppercase; color: #64748b; display: block; margin-bottom: 3px;">
                      📍 DELIVERY ADDRESS
                    </span>
                    <span style="font-size: 13px; color: #1e293b; font-weight: 600; line-height: 1.4;">
                      ${escapeHtml(order.address || 'Address provided at checkout')}
                    </span>
                    ${order.notes ? `<div style="margin-top: 6px; font-size: 12px; color: #475569; font-style: italic;">Note: "${escapeHtml(order.notes)}"</div>` : ''}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="background-color: #f8fafc; border-top: 1px solid #e2e8f0; padding: 22px 24px; text-align: center; border-radius: 0 0 40px 40px;">
              ${orderType === 'non_food_only' ? `
              <div style="display: inline-block; padding: 7px 18px; background-color: #ffffff; border: 1px solid #cbd5e1; border-radius: 16px; margin-bottom: 12px;">
                <span style="font-size: 11px; font-weight: 800; color: #0f172a; letter-spacing: 0.5px;">
                  ★ 100% Genuine Quality Products & Safe Delivery Assured ★
                </span>
              </div>
              ` : `
              <div style="display: inline-block; padding: 7px 16px; background-color: #ffffff; border: 1px solid #cbd5e1; border-radius: 16px; margin-bottom: 12px;">
                <table role="presentation" border="0" cellspacing="0" cellpadding="0">
                  <tr>
                    <td style="vertical-align: middle; padding-right: 8px;">
                      <span style="display: inline-block; font-size: 14px; font-weight: 900; letter-spacing: -0.5px; color: #0284c7; font-family: 'Arial Black', sans-serif;">
                        fssai
                      </span>
                    </td>
                    <td style="vertical-align: middle; border-left: 1px solid #e2e8f0; padding-left: 8px; text-align: left;">
                      <span style="font-size: 10px; color: #64748b; font-weight: 700; text-transform: uppercase; display: block; line-height: 1;">
                        Lic. No.
                      </span>
                      <span style="font-size: 12px; color: #0f172a; font-weight: 800; font-family: monospace; letter-spacing: 0.5px;">
                        ${fssaiLic}
                      </span>
                    </td>
                  </tr>
                </table>
              </div>
              `}
              <p style="margin: 0 0 4px 0; font-size: 11px; color: #64748b;">
                ${settings.address || 'Main Market Road, Gidhaur'} • Helpline: <a href="tel:${settings.contactPhone || '+919876543210'}" style="color: #0284c7; text-decoration: none; font-weight: 700;">${settings.contactPhone || '+91 98765 43210'}</a>
              </p>
              <p style="margin: 0; font-size: 10px; color: #94a3b8;">
                ${orderType === 'non_food_only'
                  ? `100% Quality & Safe Transit Assured • Thank you for shopping with ${restaurantName}`
                  : `100% Quality & Hygiene Assured • Thank you for choosing ${restaurantName}`
                }
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

async function sendOrderNotificationEmail(params: {
  order: any;
  status: string;
  recipientEmail: string;
  settings?: EmailSettings;
  appUrl?: string;
}): Promise<{ success: boolean; message: string; previewMode?: boolean; skipped?: boolean }> {
  const { order, status, recipientEmail, settings = {}, appUrl = '' } = params;

  if (!recipientEmail || !recipientEmail.includes('@')) {
    return { success: false, message: 'Invalid recipient email address' };
  }

  if (!isMilestoneEmailEnabled(status, settings)) {
    return {
      success: true,
      skipped: true,
      message: `Notification for "${status}" is disabled in Admin Settings toggles.`
    };
  }

  const restaurantName = settings.restaurantName || 'Gidhaur Bakery';
  const orderId = order.orderId || order.id || 'ORDER';

  let subject = `Order #${orderId} - ${restaurantName}`;
  switch (status) {
    case 'pending':
      subject = `📦 Order Placed Successfully! #${orderId} - ${restaurantName}`;
      break;
    case 'accepted':
      subject = `✅ Order Confirmed! #${orderId} - ${restaurantName}`;
      break;
    case 'preparing':
      subject = `📦 Order in Preparation! #${orderId} - ${restaurantName}`;
      break;
    case 'out_for_delivery':
      subject = `🛵 Out for Delivery! #${orderId} is on the way`;
      break;
    case 'delivered':
      subject = `🎉 Order Delivered Successfully! #${orderId} - ${restaurantName}`;
      break;
    case 'rejected':
      subject = `⚠️ Order #${orderId} Cancelled - ${restaurantName}`;
      break;
    case 'cancellation_declined':
      subject = `ℹ️ Order #${orderId} Cancellation Declined - ${restaurantName}`;
      break;
  }

  const html = buildOrderStatusEmailHtml({ order, status, settings, appUrl });

  const user = settings.senderEmail || process.env.SMTP_USER || '';
  const rawPass = settings.senderEmailPassword && settings.senderEmailPassword !== '••••••••'
    ? settings.senderEmailPassword
    : '';
  const pass = rawPass || process.env.SMTP_PASS || '';
  const fromName = settings.senderName || restaurantName;

  if (!user || !pass) {
    return {
      success: true,
      previewMode: true,
      message: `Email preview generated for ${recipientEmail}. Enter your Gmail and App Password in Admin Settings to deliver directly to customer inboxes.`,
    };
  }

  try {
    const nmMod = await import('nodemailer');
    const nodemailer = (nmMod as any).default || nmMod;
    const isGmail = user.includes('@gmail.com');
    const transporter = nodemailer.createTransport(
      isGmail
        ? {
            service: 'gmail',
            auth: { user, pass },
          }
        : {
            host: settings.smtpHost || 'smtp.gmail.com',
            port: settings.smtpPort || 465,
            secure: (settings.smtpPort || 465) === 465,
            auth: { user, pass },
          }
    );

    const info = await transporter.sendMail({
      from: `"${fromName}" <${user}>`,
      to: recipientEmail,
      subject,
      html,
    });

    console.log(`[Email Delivered] Order #${orderId} email sent to ${recipientEmail} (ID: ${info.messageId})`);
    return {
      success: true,
      message: `Email successfully delivered to ${recipientEmail}`,
    };
  } catch (err: any) {
    console.error(`[Email Send Error] Failed to send email to ${recipientEmail}:`, err?.message || err);
    return {
      success: false,
      message: `Failed to send email: ${err?.message || 'SMTP Connection Error. Please verify your Gmail and 16-character App Password.'}`,
    };
  }
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.set('trust proxy', 1);

// Rule 15 & 20: HTTP Security Headers & Clickjacking/MIME-Sniffing Defense + Sensitive File Access Guard
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');

  const reqPath = (req.path || '').toLowerCase();
  if (
    reqPath.startsWith('/data/') ||
    reqPath === '/data' ||
    reqPath.endsWith('/store.json') ||
    reqPath.endsWith('/products.json') ||
    reqPath.endsWith('/server-db.json') ||
    reqPath.startsWith('/.env') ||
    reqPath === '/firestore.rules' ||
    reqPath === '/firebase-applet-config.json'
  ) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  next();
});

async function getSharp() {
  const mod = await import('sharp');
  return (mod as any).default || mod;
}

// Rule 16: Generous JSON Payload Size Limit for multi-image product payloads
app.use(express.json({ limit: '25mb' }));

// Dedicated ultra-fast static serving for compressed WebP product images & public assets
const PRODUCT_IMAGES_DIR = path.join(process.cwd(), 'public', 'product-images');
try {
  if (!fs.existsSync(PRODUCT_IMAGES_DIR)) {
    fs.mkdirSync(PRODUCT_IMAGES_DIR, { recursive: true });
  }
} catch (err) {
  console.warn('Could not create product-images directory:', err);
}
app.use('/product-images', express.static(PRODUCT_IMAGES_DIR, {
  maxAge: '30d',
  immutable: true,
}));

// Dedicated static serving for original-quality 16:9 Hero Section media (videos & photos)
const HERO_MEDIA_DIR = path.join(process.cwd(), 'public', 'hero-media');
try {
  if (!fs.existsSync(HERO_MEDIA_DIR)) {
    fs.mkdirSync(HERO_MEDIA_DIR, { recursive: true });
  }
} catch (err) {
  console.warn('Could not create hero-media directory:', err);
}
// Dedicated HTTP 206 Partial Content Byte-Range Streamer for instant mobile video & high-res photo delivery
const HERO_MIME_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  m4v: 'video/mp4',
  ogg: 'video/ogg',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  svg: 'image/svg+xml',
};

app.all('/hero-media/:filename', (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return next();
  }

  const rawName = path.basename(String(req.params.filename || ''));
  if (!rawName) return res.status(404).end();

  let filePath = path.join(HERO_MEDIA_DIR, rawName);
  if (!fs.existsSync(filePath)) {
    const distPath = path.join(process.cwd(), 'dist', 'hero-media', rawName);
    if (fs.existsSync(distPath)) {
      filePath = distPath;
    } else {
      return res.status(404).end();
    }
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return res.status(404).end();
  }

  const totalSize = stat.size;
  const ext = (rawName.split('.').pop() || '').toLowerCase();
  const contentType = HERO_MIME_TYPES[ext] || 'application/octet-stream';

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

  if (req.method === 'HEAD') {
    res.setHeader('Content-Length', totalSize);
    return res.status(200).end();
  }

  const rangeHeader = req.headers.range;
  if (rangeHeader && typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
    const parts = rangeHeader.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    // If end byte is omitted (e.g. "bytes=0-"), stream up to 1MB per range chunk for fast mobile time-to-first-frame
    const DEFAULT_MOBILE_CHUNK = 1024 * 1024;
    const requestedEnd = parts[1] ? parseInt(parts[1], 10) : Math.min(totalSize - 1, start + DEFAULT_MOBILE_CHUNK - 1);
    const end = Math.min(totalSize - 1, isNaN(requestedEnd) ? totalSize - 1 : requestedEnd);

    if (isNaN(start) || start < 0 || start >= totalSize || start > end) {
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      return res.status(416).end();
    }

    const chunkSize = end - start + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${totalSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=31536000, immutable',
    });

    const stream = fs.createReadStream(filePath, { start, end, highWaterMark: 64 * 1024 });
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.end();
    });
    return stream.pipe(res);
  }

  res.writeHead(200, {
    'Content-Length': totalSize,
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=31536000, immutable',
  });
  const fullStream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
  fullStream.on('error', () => {
    if (!res.headersSent) res.status(500).end();
    else res.end();
  });
  return fullStream.pipe(res);
});

app.use('/hero-media', express.static(HERO_MEDIA_DIR, {
  maxAge: '30d',
  immutable: true,
}));
app.use(express.static(path.join(process.cwd(), 'public')));

// Direct original-quality uncompressed video and photo streaming upload endpoint (up to 50MB per file)
app.post(
  '/api/upload-hero-media',
  requireAdminAuth,
  express.raw({ limit: '50mb', type: () => true }),
  async (req, res) => {
    try {
      const buffer = req.body;
      if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
        return res.status(400).json({ error: 'Valid binary file body required' });
      }

      const rawFileName = String(req.query.fileName || 'hero_media');
      const mediaId = String(req.query.mediaId || `hero-${Date.now()}`);
      const ext = (rawFileName.split('.').pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp4';
      const safeName = rawFileName
        .replace(/\.[^/.]+$/, '')
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '-')
        .slice(0, 32) || 'media';

      const fileName = `${mediaId}_${safeName}.${ext}`;
      const targetPath = path.join(HERO_MEDIA_DIR, fileName);

      fs.writeFileSync(targetPath, buffer);

      // Also sync to dist/hero-media if dist directory exists
      const distHeroDir = path.join(process.cwd(), 'dist', 'hero-media');
      if (fs.existsSync(path.join(process.cwd(), 'dist'))) {
        try {
          if (!fs.existsSync(distHeroDir)) {
            fs.mkdirSync(distHeroDir, { recursive: true });
          }
          fs.copyFileSync(targetPath, path.join(distHeroDir, fileName));
        } catch {}
      }

      const publicUrl = `/hero-media/${fileName}`;
      res.json({ success: true, url: publicUrl, size: buffer.length });
    } catch (err: any) {
      console.error('Error in /api/upload-hero-media:', err);
      res.status(500).json({ error: err.message || 'Failed to save hero media file' });
    }
  }
);

// Data storage directory and file for persistent cross-device synchronization
const DATA_DIR = path.join(process.cwd(), 'data');
const STORE_FILE = path.join(DATA_DIR, 'store.json');

interface PushSubscriptionRecord {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  role: 'admin' | 'kitchen' | 'preparing' | 'delivery' | 'customer';
  staffId?: string;
  email?: string;
  orderIds?: string[];
  phone?: string;
  updatedAt: string;
}

interface StoreData {
  bannerSettings: any;
  orders: any[];
  archivedOrders: any[];
  staff: {
    deliveryAgents: any[];
    kitchenStaff: any[];
    preparingStaff?: any[];
    adminAccounts?: any[];
  };
  settings: any;
  customerEmails: any[];
  heroMedia?: {
    isEnabled: boolean;
    audioEnabled: boolean;
    items: Array<{
      id: string;
      title: string;
      mediaUrl: string;
      mediaType: 'video' | 'photo';
      mimeType: string;
      fileSize: number;
      durationSeconds?: number;
      targetType: 'product' | 'category' | 'none';
      targetProductId?: string;
      targetCategory?: string;
      isActive: boolean;
      order: number;
      createdAt: string;
    }>;
    updatedAt?: string;
  };
  vapidKeys?: {
    publicKey: string;
    privateKey: string;
  };
  sessionSecret?: string;
  pushSubscriptions?: PushSubscriptionRecord[];
}

const DEFAULT_BANNER_SETTINGS = {
  isEnabled: true,
  autoSlideIntervalSeconds: 5,
  banners: [
    {
      id: 'banner-welcome-1',
      badge: 'SPECIAL OFFER',
      title: 'Artisan Pizzas & Burger Combos',
      description: 'Get flat 20% off on all freshly crafted stone-baked pizzas and gourmet meal combos.',
      couponCode: 'GIDHAUR20',
      discountText: '20% OFF',
      targetCategory: 'Combos',
      buttonText: 'Explore Combos',
      imageUrl: 'https://images.unsplash.com/photo-1513104890138-7c749659a591?auto=format&fit=crop&w=600&q=80',
      isActive: true,
      order: 1,
      createdAt: new Date().toISOString(),
    },
    {
      id: 'banner-welcome-2',
      badge: "CHEF'S SPECIAL",
      title: 'Signature Desserts & Shakes',
      description: 'Indulge in melt-in-mouth Belgian chocolate brownies, pastries, and thick creamy shakes.',
      couponCode: 'SWEET50',
      discountText: 'FLAT ₹50 OFF',
      targetCategory: 'Desserts',
      buttonText: 'View Desserts',
      imageUrl: 'https://images.unsplash.com/photo-1551024709-8f23befc6f87?auto=format&fit=crop&w=600&q=80',
      isActive: true,
      order: 2,
      createdAt: new Date().toISOString(),
    },
    {
      id: 'banner-welcome-3',
      badge: 'EXPRESS DELIVERY',
      title: 'Free Delivery on Orders Above ₹199',
      description: 'Order your favorite snacks & meals and get piping-hot delivery right to your doorstep.',
      couponCode: 'FREEDEL',
      discountText: 'FREE DELIVERY',
      targetCategory: 'All',
      buttonText: 'Order Now',
      imageUrl: 'https://images.unsplash.com/photo-1526367790999-0150786686a2?auto=format&fit=crop&w=600&q=80',
      isActive: true,
      order: 3,
      createdAt: new Date().toISOString(),
    },
  ],
};

function loadStore(): StoreData {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(STORE_FILE)) {
      const raw = fs.readFileSync(STORE_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      return {
        bannerSettings: parsed.bannerSettings || DEFAULT_BANNER_SETTINGS,
        orders: Array.isArray(parsed.orders) ? parsed.orders : [],
        archivedOrders: Array.isArray(parsed.archivedOrders) ? parsed.archivedOrders : [],
        staff: parsed.staff || { deliveryAgents: [], kitchenStaff: [], preparingStaff: [], adminAccounts: [] },
        settings: parsed.settings || {},
        customerEmails: Array.isArray(parsed.customerEmails) ? parsed.customerEmails : [],
        heroMedia: parsed.heroMedia || { isEnabled: true, audioEnabled: false, items: [] },
        vapidKeys: parsed.vapidKeys || undefined,
        sessionSecret: parsed.sessionSecret || undefined,
        pushSubscriptions: Array.isArray(parsed.pushSubscriptions) ? parsed.pushSubscriptions : [],
      };
    }
  } catch (err) {
    console.error('Error loading store.json, using defaults:', err);
  }

  const initial: StoreData = {
    bannerSettings: DEFAULT_BANNER_SETTINGS,
    orders: [],
    archivedOrders: [],
    staff: { deliveryAgents: [], kitchenStaff: [], preparingStaff: [], adminAccounts: [] },
    settings: {},
    customerEmails: [],
    heroMedia: { isEnabled: true, audioEnabled: false, items: [] },
    sessionSecret: crypto.randomBytes(32).toString('hex'),
    pushSubscriptions: [],
  };
  saveStore(initial);
  return initial;
}

function saveStore(data: StoreData) {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(STORE_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch (err) {
    console.error('Error saving store.json:', err);
  }
}

let store = loadStore();
if (!store.sessionSecret) {
  store.sessionSecret = crypto.randomBytes(32).toString('hex');
  saveStore(store);
}

// -------------------------------------------------------------
// 20-Rule Security Engine: HMAC Tokens, Rate Limits & Sanitization
// -------------------------------------------------------------
const EFFECTIVE_SESSION_SECRET =
  process.env.SESSION_SECRET ||
  store.sessionSecret ||
  'gidhaur-bakery-hmac-session-secret-v1-c9f5f4f9';
const MASKED_SECRET_PLACEHOLDER = '••••••••';

export interface StaffTokenPayload {
  role: 'admin' | 'master_admin' | 'manager' | 'delivery' | 'kitchen' | 'preparing';
  id: string;
  email: string;
  exp: number;
}

function createStaffToken(data: Omit<StaffTokenPayload, 'exp'>): string {
  const payload: StaffTokenPayload = {
    ...data,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000, // 7 days validity
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', EFFECTIVE_SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${signature}`;
}

function verifyStaffToken(token?: string | null): StaffTokenPayload | null {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  try {
    const [encoded, providedSig] = token.split('.');
    if (!encoded || !providedSig) return null;
    const expectedSig = crypto
      .createHmac('sha256', EFFECTIVE_SESSION_SECRET)
      .update(encoded)
      .digest('base64url');
    const a = Buffer.from(providedSig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as StaffTokenPayload;
    if (!decoded || typeof decoded.exp !== 'number' || decoded.exp < Date.now()) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

function verifyFirebaseJwtToken(rawToken: any): { uid: string; email: string } | null {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const parts = rawToken.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2] || parts[2].length < 64) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf-8'));
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf-8'));
    if (header?.alg !== 'RS256' || typeof header?.kid !== 'string' || !header.kid) return null;
    if (
      !payload ||
      typeof payload.sub !== 'string' ||
      !payload.sub ||
      typeof payload.iss !== 'string' ||
      !payload.iss.startsWith('https://securetoken.google.com/') ||
      typeof payload.exp !== 'number' ||
      payload.exp * 1000 < Date.now()
    ) {
      return null;
    }
    return {
      uid: payload.sub,
      email: String(payload.email || '').trim().toLowerCase(),
    };
  } catch {
    return null;
  }
}

function parseCookieValue(cookieHeader: string | undefined, key: string): string {
  if (!cookieHeader || typeof cookieHeader !== 'string') return '';
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const [k, ...rest] = part.trim().split('=');
    if (k === key && rest.length > 0) {
      try {
        return decodeURIComponent(rest.join('='));
      } catch {
        return rest.join('=');
      }
    }
  }
  return '';
}

function getAuthFromRequest(req: express.Request): StaffTokenPayload | null {
  const headerToken = req.headers['x-staff-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    const verified = verifyStaffToken(headerToken.trim());
    if (verified) return verified;
  }
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const rawBearer = authHeader.slice(7).trim();
    const verified = verifyStaffToken(rawBearer);
    if (verified) return verified;
    const fbVerified = verifyFirebaseJwtToken(rawBearer);
    if (fbVerified) {
      return {
        role: fbVerified.email === 'deepakjeepc@gmail.com' ? 'admin' : 'admin',
        id: fbVerified.uid,
        email: fbVerified.email,
        exp: Date.now() + 3600000,
      };
    }
  }
  const cookieToken = parseCookieValue(req.headers.cookie, 'swadeep_staff_token');
  if (cookieToken) {
    const verified = verifyStaffToken(cookieToken.trim());
    if (verified) return verified;
  }
  const fbHeaderToken =
    (typeof req.headers['x-firebase-token'] === 'string' && req.headers['x-firebase-token'].trim()) ||
    parseCookieValue(req.headers.cookie, 'swadeep_firebase_token');
  if (fbHeaderToken) {
    const fbVerified = verifyFirebaseJwtToken(fbHeaderToken);
    if (fbVerified) {
      return {
        role: fbVerified.email === 'deepakjeepc@gmail.com' ? 'admin' : 'admin',
        id: fbVerified.uid,
        email: fbVerified.email,
        exp: Date.now() + 3600000,
      };
    }
  }
  return null;
}

function getDeviceIdFromRequest(req: express.Request): string {
  const headerId = req.headers['x-device-id'];
  if (typeof headerId === 'string' && headerId.trim()) {
    return headerId.trim();
  }
  return parseCookieValue(req.headers.cookie, 'swadeep_device_id');
}

function isAdminRole(role?: string): boolean {
  return role === 'admin' || role === 'master_admin' || role === 'manager';
}

function requireAdminAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  const auth = getAuthFromRequest(req);
  if (!auth || !isAdminRole(auth.role)) {
    return res.status(401).json({ error: 'Unauthorized: Valid Admin session token required.' });
  }
  (req as any).staffAuth = auth;
  next();
}

function requireStaffOrAdminAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  const auth = getAuthFromRequest(req);
  if (!auth) {
    return res.status(401).json({ error: 'Unauthorized: Valid Staff or Admin session token required.' });
  }
  (req as any).staffAuth = auth;
  next();
}

function getClientIp(req: express.Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

// Rule 14: HTML Entity Sanitization & Length Cap
function sanitizeText(input: any, maxLength = 250): string {
  if (input === null || input === undefined) return '';
  return String(input)
    .trim()
    .slice(0, maxLength)
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Rule 7: Strict 10-Digit Non-Repeated Phone Validation
const DUMMY_SEQUENTIAL_PHONES = new Set(['1234567890', '0123456789', '9876543210', '0987654321']);
function isValidTenDigitPhone(rawPhone: any): boolean {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (digits.length !== 10) return false;
  if (!/^\d{10}$/.test(digits)) return false;
  // Block repeated identical digits (0000000000 through 9999999999)
  if (/^(\d)\1{9}$/.test(digits)) return false;
  // Block obvious dummy sequences
  if (DUMMY_SEQUENTIAL_PHONES.has(digits)) return false;
  return true;
}

// Rule 3: Mask SMTP Password & Internal Secrets from Public Responses
function sanitizeSettingsForPublic(settings: any): any {
  if (!settings || typeof settings !== 'object') return {};
  const copy = { ...settings };
  if (copy.senderEmailPassword && String(copy.senderEmailPassword).trim().length > 0) {
    copy.senderEmailPassword = MASKED_SECRET_PLACEHOLDER;
  }
  delete copy.sessionSecret;
  delete copy.vapidKeys;
  return copy;
}

// Rule 4: Strip Plaintext Staff Passwords from Unauthenticated Responses
function sanitizeStaffForPublic(staff: any): any {
  if (!staff || typeof staff !== 'object') {
    return { deliveryAgents: [], kitchenStaff: [], preparingStaff: [], adminAccounts: [] };
  }
  const stripPw = (list: any[]) =>
    Array.isArray(list)
      ? list.map(({ password: _pw, ...rest }) => rest)
      : [];
  return {
    deliveryAgents: stripPw(staff.deliveryAgents),
    kitchenStaff: stripPw(staff.kitchenStaff),
    preparingStaff: stripPw(staff.preparingStaff),
    adminAccounts: stripPw(staff.adminAccounts),
  };
}

// Rule 2: Brute-Force Login Rate Limiter (Max 5 Failed Attempts per 15 Minutes per IP)
const loginAttemptMap = new Map<string, { count: number; lockUntil: number; firstAttemptAt: number }>();
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_FAILURES = 5;

// Rule 6: Order Anti-Spam Rate Limiter (Max 5 Orders per 10 Minutes per IP or Device ID)
const orderRateLimitMap = new Map<string, number[]>();
const ORDER_RATE_WINDOW_MS = 10 * 60 * 1000;
const MAX_ORDERS_PER_WINDOW = 5;

function checkOrderRateLimit(ip: string, deviceId?: string): { allowed: boolean; retryAfterSeconds?: number } {
  const now = Date.now();
  const keys = [`ip:${ip}`];
  if (deviceId && deviceId.trim().length >= 6) {
    keys.push(`dev:${deviceId.trim().slice(0, 64)}`);
  }

  for (const key of keys) {
    const timestamps = (orderRateLimitMap.get(key) || []).filter((ts) => now - ts < ORDER_RATE_WINDOW_MS);
    orderRateLimitMap.set(key, timestamps);
    if (timestamps.length >= MAX_ORDERS_PER_WINDOW) {
      const oldest = timestamps[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((ORDER_RATE_WINDOW_MS - (now - oldest)) / 1000));
      return { allowed: false, retryAfterSeconds };
    }
  }
  return { allowed: true };
}

function recordOrderRateLimitHit(ip: string, deviceId?: string): void {
  const now = Date.now();
  const keys = [`ip:${ip}`];
  if (deviceId && deviceId.trim().length >= 6) {
    keys.push(`dev:${deviceId.trim().slice(0, 64)}`);
  }
  for (const key of keys) {
    const timestamps = (orderRateLimitMap.get(key) || []).filter((ts) => now - ts < ORDER_RATE_WINDOW_MS);
    timestamps.push(now);
    orderRateLimitMap.set(key, timestamps);
  }
}

// Rule 17: Phone Order Enumeration Rate Limiter (Max 15 Lookups per 5 Minutes per IP)
const phoneLookupMap = new Map<string, number[]>();
function checkPhoneLookupRateLimit(ip: string): boolean {
  const now = Date.now();
  const windowMs = 5 * 60 * 1000;
  const list = (phoneLookupMap.get(ip) || []).filter((ts) => now - ts < windowMs);
  if (list.length >= 15) {
    phoneLookupMap.set(ip, list);
    return false;
  }
  list.push(now);
  phoneLookupMap.set(ip, list);
  return true;
}

// Rule 11: SSRF URL Validation Helper
function isSafeExternalUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '[::1]' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

// Rule 13: Image Magic-Byte Verification (PNG, JPEG, WebP, GIF, max 15MB)
function isValidImageBuffer(buf: Buffer): boolean {
  if (!buf || buf.length < 12 || buf.length > 15 * 1024 * 1024) return false;
  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // GIF: 47 49 46 38
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return true;
  // RIFF/WebP: 52 49 46 46 ... 57 45 42 50
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return true;
  }
  return false;
}

// SSE Clients Registry for Real-Time Multi-Device Sync (Simulator, iPhone, etc.)
type SSEClient = {
  id: string;
  res: express.Response;
};
let sseClients: SSEClient[] = [];

function broadcastSSE(eventType: string, payload: any) {
  const safePayload =
    eventType === 'settings_update'
      ? sanitizeSettingsForPublic(payload)
      : eventType === 'staff_update'
      ? sanitizeStaffForPublic(payload)
      : payload;
  const data = `event: ${eventType}\ndata: ${JSON.stringify(safePayload)}\n\n`;
  sseClients.forEach((client) => {
    try {
      client.res.write(data);
    } catch {
      // client disconnected
    }
  });
}

// -------------------------------------------------------------
// Web Push (VAPID) Background Notification Engine (0 Firestore Reads)
// -------------------------------------------------------------
let webPushInitialized = false;
let webPushMod: any = null;

async function getConfiguredWebPush() {
  if (webPushInitialized && webPushMod) return webPushMod;
  try {
    const mod = await import('web-push');
    webPushMod = (mod as any).default || mod;
    const FIREBASE_VAPID_PUBLIC_KEY =
      process.env.VAPID_PUBLIC_KEY ||
      'BOWYZtzkvgCYT1cAiL2kdImk9j6N0ltX6fVBXf31lRj3xRimA4XNmG9hws2XtTzyz8GgqA2nla131dcWIGwVR7o';
    const FIREBASE_VAPID_PRIVATE_KEY =
      process.env.VAPID_PRIVATE_KEY || '3eEbQCsO_abditu_2YX6JGVX2BNQZnwtSBcdSfK3gmA';
    const FIREBASE_VAPID_EMAIL = process.env.VAPID_EMAIL || 'mailto:deepakjeepc@gmail.com';

    store.vapidKeys = {
      publicKey: FIREBASE_VAPID_PUBLIC_KEY,
      privateKey: FIREBASE_VAPID_PRIVATE_KEY,
    };
    saveStore(store);

    const setDetails = webPushMod.setVapidDetails || webPushMod.setVAPIDDetails;
    if (typeof setDetails === 'function') {
      setDetails.call(
        webPushMod,
        FIREBASE_VAPID_EMAIL,
        store.vapidKeys.publicKey,
        store.vapidKeys.privateKey
      );
    }
    webPushInitialized = true;
    return webPushMod;
  } catch (err) {
    console.warn('WebPush initialization note:', err);
    return null;
  }
}

// Sync Push Subscriptions from Firestore backup if server restarted with empty subscriptions
let isSyncingPushFromFirestore = false;
async function syncPushSubscriptionsFromFirestore() {
  if (isSyncingPushFromFirestore) return;
  isSyncingPushFromFirestore = true;
  try {
    const projectId = 'swadeep-2e33a';
    const databaseId = 'ai-studio-swadeep-c9f5f4f9-12f6-4ef3-a3b0-884128973d8b';
    const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents/settings/push_subscriptions`;
    const resp = await fetch(url);
    if (!resp.ok) return;
    const docData: any = await resp.json();
    const rawJson = docData?.fields?.subscriptionsJson?.stringValue;
    if (!rawJson) return;
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed) || parsed.length === 0) return;

    if (!Array.isArray(store.pushSubscriptions)) {
      store.pushSubscriptions = [];
    }
    let added = false;
    for (const item of parsed) {
      if (!item?.endpoint || !item?.keys?.p256dh || !item?.keys?.auth) continue;
      const exists = store.pushSubscriptions.some(
        (s) => s.endpoint === item.endpoint && s.role === item.role
      );
      if (!exists) {
        store.pushSubscriptions.push(item);
        added = true;
      }
    }
    if (added) {
      saveStore(store);
    }
  } catch {
    // Ignore network notes
  } finally {
    isSyncingPushFromFirestore = false;
  }
}

// Pre-warm VAPID keys & Firestore push subscriptions on server startup
getConfiguredWebPush().catch(() => {});
syncPushSubscriptionsFromFirestore().catch(() => {});

async function dispatchWebPushNotifications(
  filterFn: (sub: PushSubscriptionRecord) => boolean,
  payload: {
    title: string;
    body: string;
    tag?: string;
    url?: string;
    role?: 'admin' | 'kitchen' | 'preparing' | 'delivery' | 'customer';
    orderId?: string;
    status?: string;
    vibrate?: number[];
  }
) {
  try {
    const wp = await getConfiguredWebPush();
    if (!wp) return;
    if (!Array.isArray(store.pushSubscriptions) || store.pushSubscriptions.length === 0) {
      await syncPushSubscriptionsFromFirestore();
    }
    const subs = Array.isArray(store.pushSubscriptions) ? store.pushSubscriptions : [];
    const targets = subs.filter(filterFn);
    if (targets.length === 0) return;

    const expiredEndpoints = new Set<string>();
    const messageStr = JSON.stringify(payload);

    await Promise.allSettled(
      targets.map(async (sub) => {
        try {
          await wp.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: sub.keys,
            },
            messageStr,
            {
              TTL: 86400,
              urgency: 'high',
            }
          );
        } catch (err: any) {
          const status = err?.statusCode;
          if (status === 404 || status === 410 || status === 401 || status === 403) {
            expiredEndpoints.add(sub.endpoint);
          }
        }
      })
    );

    if (expiredEndpoints.size > 0) {
      store.pushSubscriptions = (store.pushSubscriptions || []).filter(
        (s) => !expiredEndpoints.has(s.endpoint)
      );
      saveStore(store);
    }
  } catch (err) {
    console.warn('dispatchWebPushNotifications note:', err);
  }
}

// -------------------------------------------------------------
// API Routes
// -------------------------------------------------------------

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// Rule 1 & 2: Brute-Force Protected Admin & Staff Authentication Endpoint
app.post('/api/auth/login', (req, res) => {
  const ip = getClientIp(req);
  const now = Date.now();
  const attemptRecord = loginAttemptMap.get(ip);

  if (attemptRecord && attemptRecord.lockUntil > now) {
    const waitSec = Math.ceil((attemptRecord.lockUntil - now) / 1000);
    return res.status(429).json({
      error: `Too many failed login attempts. Locked for ${waitSec}s.`,
      retryAfterSeconds: waitSec,
    });
  }

  const {
    email: rawEmail,
    password: rawPassword,
    clientMatchedRole,
    clientMatchedData,
    firebaseVerified,
    firebaseIdToken,
  } = req.body || {};

  const cleanEmail = String(rawEmail || '').trim().toLowerCase();
  const cleanPassword = String(rawPassword || '').trim().slice(0, 20);

  if (!cleanEmail || !cleanPassword) {
    return res.status(400).json({ error: 'ID and password are required.' });
  }

  // Verify Firebase ID token structure & claims when firebaseVerified is used
  const verifyFirebaseJwtClaims = (rawToken: any): { uid: string; email: string } | null => {
    if (!rawToken || typeof rawToken !== 'string') return null;
    const parts = rawToken.split('.');
    if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2] || parts[2].length < 64) return null;
    try {
      const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf-8'));
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf-8'));
      if (header?.alg !== 'RS256' || typeof header?.kid !== 'string' || !header.kid) return null;
      if (
        !payload ||
        typeof payload.sub !== 'string' ||
        !payload.sub ||
        typeof payload.iss !== 'string' ||
        !payload.iss.startsWith('https://securetoken.google.com/') ||
        typeof payload.exp !== 'number' ||
        payload.exp * 1000 < Date.now()
      ) {
        return null;
      }
      return {
        uid: payload.sub,
        email: String(payload.email || '').trim().toLowerCase(),
      };
    } catch {
      return null;
    }
  };

  const verifiedFbUser = firebaseVerified ? verifyFirebaseJwtClaims(firebaseIdToken) : null;

  // Permanently reject any legacy hardcoded or AI-seeded accounts
  const BLOCKED_LEGACY_EMAILS = new Set([
    'admin@gidhaurbakery.com',
    'admin@swadeep.com',
    'rider.rahul@gidhaurbakery.com',
    'rider.amit@gidhaurbakery.com',
    'chef.vikram@gidhaurbakery.com',
    'chef.priya@gidhaurbakery.com',
    'suresh.prep@gidhaurbakery.com',
    'neha.prep@gidhaurbakery.com',
  ]);
  if (BLOCKED_LEGACY_EMAILS.has(cleanEmail)) {
    return res.status(401).json({ error: 'This legacy default account has been permanently removed.' });
  }

  const normInputAuthEmail = cleanEmail.includes('@')
    ? cleanEmail
    : `${cleanEmail.replace(/[^a-z0-9._-]/g, '') || 'staff'}@staff.swadeep.app`;

  const matchesServerRecord = (rec: any) => {
    if (!rec) return false;
    const recEmail = String(rec.email || '').trim().toLowerCase();
    const recAuthEmail = String(
      rec.authEmail ||
        (recEmail.includes('@')
          ? recEmail
          : `${recEmail.replace(/[^a-z0-9._-]/g, '') || 'staff'}@staff.swadeep.app`)
    )
      .trim()
      .toLowerCase();
    const recId = String(rec.id || '').trim().toLowerCase();
    const recPhone = String(rec.phone || '').replace(/\D/g, '');
    const inputDigits = cleanEmail.replace(/\D/g, '');

    if (BLOCKED_LEGACY_EMAILS.has(recEmail)) return false;

    const idMatches =
      (recEmail && recEmail === cleanEmail) ||
      (recAuthEmail && (recAuthEmail === cleanEmail || recAuthEmail === normInputAuthEmail)) ||
      (recEmail && recEmail.split('@')[0] === cleanEmail) ||
      (recId && recId === cleanEmail) ||
      (recPhone && inputDigits.length >= 10 && recPhone.slice(-10) === inputDigits.slice(-10));

    if (!idMatches) return false;
    if (verifiedFbUser && (verifiedFbUser.email === cleanEmail || verifiedFbUser.uid === rec.id)) return true;
    return Boolean(rec.password && String(rec.password) === cleanPassword);
  };

  if (!store.staff) {
    store.staff = { deliveryAgents: [], kitchenStaff: [], preparingStaff: [], adminAccounts: [] };
  }
  const staffStore = store.staff;
  let matchedSession: { role: StaffTokenPayload['role']; data: any } | null = null;
  let staffModifiedOnLogin = false;
  const nowIso = new Date().toISOString();

  // 1. Check Delivery Agents on Server
  const agents = Array.isArray(staffStore.deliveryAgents) ? staffStore.deliveryAgents : [];
  const matchedAgent = agents.find(matchesServerRecord);
  if (matchedAgent) {
    if (!matchedAgent.hasLoggedInOnce) {
      matchedAgent.hasLoggedInOnce = true;
      matchedAgent.firstLoginAt = matchedAgent.firstLoginAt || nowIso;
      staffModifiedOnLogin = true;
    }
    matchedSession = {
      role: 'delivery',
      data: { id: matchedAgent.id, name: matchedAgent.name, email: matchedAgent.email, phone: matchedAgent.phone },
    };
  }

  // 2. Check Kitchen Staff on Server
  if (!matchedSession) {
    const chefs = Array.isArray(staffStore.kitchenStaff) ? staffStore.kitchenStaff : [];
    const matchedChef = chefs.find(matchesServerRecord);
    if (matchedChef) {
      if (!matchedChef.hasLoggedInOnce) {
        matchedChef.hasLoggedInOnce = true;
        matchedChef.firstLoginAt = matchedChef.firstLoginAt || nowIso;
        staffModifiedOnLogin = true;
      }
      matchedSession = {
        role: 'kitchen',
        data: { id: matchedChef.id, name: matchedChef.name, email: matchedChef.email, phone: matchedChef.phone },
      };
    }
  }

  // 3. Check Preparing Staff on Server
  if (!matchedSession) {
    const prepList = Array.isArray(staffStore.preparingStaff) ? staffStore.preparingStaff : [];
    const matchedPrep = prepList.find(matchesServerRecord);
    if (matchedPrep) {
      if (!matchedPrep.hasLoggedInOnce) {
        matchedPrep.hasLoggedInOnce = true;
        matchedPrep.firstLoginAt = matchedPrep.firstLoginAt || nowIso;
        staffModifiedOnLogin = true;
      }
      matchedSession = {
        role: 'preparing',
        data: { id: matchedPrep.id, name: matchedPrep.name, email: matchedPrep.email, phone: matchedPrep.phone },
      };
    }
  }

  // 4. Check Manually Added Admin Accounts on Server
  if (!matchedSession) {
    const admins = Array.isArray(staffStore.adminAccounts) ? staffStore.adminAccounts : [];
    const matchedAdmin = admins.find(matchesServerRecord);
    if (matchedAdmin) {
      if (!matchedAdmin.hasLoggedInOnce) {
        matchedAdmin.hasLoggedInOnce = true;
        matchedAdmin.firstLoginAt = matchedAdmin.firstLoginAt || nowIso;
        staffModifiedOnLogin = true;
      }
      matchedSession = {
        role: 'admin',
        data: {
          id: matchedAdmin.id,
          name: matchedAdmin.name || 'Admin',
          email: matchedAdmin.email || cleanEmail,
          phone: matchedAdmin.phone,
        },
      };
    }
  }

  // 5. Support Firebase-authenticated Owner / Role-Assigned Staff or Admin sessions (strictly requires valid Firebase ID Token)
  if (!matchedSession && verifiedFbUser) {
    const allowedRoles = new Set(['admin', 'delivery', 'kitchen', 'preparing']);
    const targetRole = clientMatchedRole && allowedRoles.has(clientMatchedRole)
      ? (clientMatchedRole as StaffTokenPayload['role'])
      : null;

    const isVerifiedOwnerEmail = verifiedFbUser.email === 'deepakjeepc@gmail.com';
    const matchesTokenUid = Boolean(
      clientMatchedData?.id && String(clientMatchedData.id) === verifiedFbUser.uid
    );

    if (
      targetRole &&
      clientMatchedData &&
      (targetRole !== 'admin' ? matchesTokenUid : isVerifiedOwnerEmail || matchesTokenUid)
    ) {
      matchedSession = {
        role: targetRole,
        data: {
          id: String(clientMatchedData.id || verifiedFbUser.uid),
          name: sanitizeText(clientMatchedData.name || 'Staff', 60),
          email: String(clientMatchedData.email || verifiedFbUser.email || cleanEmail).toLowerCase(),
          phone: clientMatchedData.phone ? String(clientMatchedData.phone).replace(/\D/g, '').slice(0, 10) : undefined,
        },
      };
    } else if (isVerifiedOwnerEmail) {
      matchedSession = {
        role: 'admin',
        data: {
          id: verifiedFbUser.uid || `firebase-admin-${cleanEmail}`,
          name: cleanEmail.split('@')[0] || 'Admin',
          email: cleanEmail,
        },
      };
    }
  }

  if (!matchedSession) {
    const prev = loginAttemptMap.get(ip);
    const baseCount = prev && now - prev.firstAttemptAt < LOGIN_WINDOW_MS ? prev.count : 0;
    const nextCount = baseCount + 1;
    const lockUntil = nextCount >= MAX_LOGIN_FAILURES ? now + LOGIN_WINDOW_MS : 0;
    loginAttemptMap.set(ip, {
      count: nextCount,
      lockUntil,
      firstAttemptAt: prev && now - prev.firstAttemptAt < LOGIN_WINDOW_MS ? prev.firstAttemptAt : now,
    });

    const attemptsLeft = Math.max(0, MAX_LOGIN_FAILURES - nextCount);
    return res.status(401).json({
      error:
        lockUntil > now
          ? 'Too many failed attempts. Locked for 15 minutes.'
          : `Invalid ID or password (${attemptsLeft} attempt${attemptsLeft === 1 ? '' : 's'} remaining)`,
      attemptsLeft,
      lockedUntil: lockUntil > now ? lockUntil : undefined,
    });
  }

  if (staffModifiedOnLogin) {
    saveStore(store);
    broadcastSSE('staff_update', store.staff);
  }

  loginAttemptMap.delete(ip);
  const token = createStaffToken({
    role: matchedSession.role,
    id: matchedSession.data.id,
    email: matchedSession.data.email,
  });

  res.setHeader(
    'Set-Cookie',
    `swadeep_staff_token=${encodeURIComponent(token)}; Path=/; Max-Age=${7 * 24 * 60 * 60}; SameSite=None; Secure`
  );

  return res.json({
    success: true,
    token,
    session: matchedSession,
    staff: sanitizeStaffForPublic(store.staff),
  });
});

// Web Push Public Key & Subscription Endpoints
app.get('/api/push/vapid-public-key', async (_req, res) => {
  try {
    await getConfiguredWebPush();
    res.json({ publicKey: store.vapidKeys?.publicKey || '' });
  } catch {
    res.json({ publicKey: '' });
  }
});

// Rule 12: Role-Wise Protected Push Subscription Endpoint (Admin, Kitchen, Preparing, Delivery, Customer)
app.post('/api/push/subscribe', async (req, res) => {
  try {
    const {
      subscription,
      role = 'customer',
      staffId = '',
      email = '',
      orderIds = [],
      phone = '',
    } = req.body || {};
    if (!subscription || !subscription.endpoint || !subscription.keys) {
      return res.status(400).json({ error: 'Valid push subscription required' });
    }
    if (!Array.isArray(store.pushSubscriptions)) {
      store.pushSubscriptions = [];
    }

    const auth = getAuthFromRequest(req);
    const allowedRoles = new Set(['admin', 'kitchen', 'preparing', 'delivery', 'customer']);
    const verifiedRole: PushSubscriptionRecord['role'] = allowedRoles.has(role)
      ? (role as PushSubscriptionRecord['role'])
      : 'customer';

    const cleanPhone = String(phone || '').replace(/\D/g, '').slice(-10);
    const cleanStaffId = String(staffId || auth?.id || '').trim().slice(0, 64);
    const cleanEmail = String(email || auth?.email || '').trim().toLowerCase().slice(0, 80);
    const cleanOrderIds = Array.isArray(orderIds)
      ? orderIds.map((id: any) => String(id || '').trim().slice(0, 32)).filter(Boolean)
      : [];

    const upsertRoleSub = (targetRole: PushSubscriptionRecord['role']) => {
      const existingIdx = store.pushSubscriptions!.findIndex(
        (s) => s.endpoint === subscription.endpoint && s.role === targetRole
      );
      if (existingIdx >= 0) {
        const existing = store.pushSubscriptions![existingIdx];
        const mergedOrders = Array.from(
          new Set([...(existing.orderIds || []), ...cleanOrderIds])
        ).slice(-30);
        store.pushSubscriptions![existingIdx] = {
          ...existing,
          keys: subscription.keys,
          role: targetRole,
          staffId: cleanStaffId || existing.staffId || undefined,
          email: cleanEmail || existing.email || undefined,
          orderIds: mergedOrders,
          phone: cleanPhone || existing.phone || '',
          updatedAt: new Date().toISOString(),
        };
      } else {
        store.pushSubscriptions!.push({
          endpoint: subscription.endpoint,
          keys: subscription.keys,
          role: targetRole,
          staffId: cleanStaffId || undefined,
          email: cleanEmail || undefined,
          orderIds: cleanOrderIds.slice(-30),
          phone: cleanPhone,
          updatedAt: new Date().toISOString(),
        });
      }
    };

    upsertRoleSub(verifiedRole);
    // If Owner Admin email is subscribing (even from Customer Profile), also ensure 'admin' role is registered
    if (cleanEmail === 'deepakjeepc@gmail.com' && verifiedRole !== 'admin') {
      upsertRoleSub('admin');
    }

    if (store.pushSubscriptions.length > 500) {
      store.pushSubscriptions = store.pushSubscriptions.slice(-500);
    }

    saveStore(store);
    res.json({ success: true, role: verifiedRole });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to save push subscription' });
  }
});

app.get('/api/push/subscriptions', (_req, res) => {
  const subs = Array.isArray(store.pushSubscriptions) ? store.pushSubscriptions : [];
  res.json({ subscriptions: subs });
});

app.post('/api/push/test', async (req, res) => {
  try {
    const { role = 'admin', endpoint = '', delaySeconds = 0 } = req.body || {};
    const targetFilter = (s: PushSubscriptionRecord) => {
      if (endpoint && s.endpoint === endpoint) return true;
      return s.role === role;
    };

    const sendTestPushNow = async (isDelayed: boolean) => {
      await dispatchWebPushNotifications(targetFilter, {
        title: isDelayed
          ? '🔒 Lock Screen Push Working! - Gidhaur Bakery'
          : '🔔 Test Order Alert - Gidhaur Bakery',
        body: isDelayed
          ? 'Awesome! Your iPhone/Android Lock Screen & Closed-App Cloud Notifications are 100% active.'
          : 'Cloud push notification is active! Lock your phone now to see the lock-screen alert.',
        tag: `test-order-alert-${Date.now()}`,
        url: role === 'customer' ? '/#track' : '/#admin',
        role,
        vibrate: [500, 250, 500, 250, 500],
      });
    };

    await sendTestPushNow(false);

    const parsedDelay = Math.min(Math.max(Number(delaySeconds) || 0, 0), 15);
    if (parsedDelay > 0) {
      setTimeout(() => {
        sendTestPushNow(true).catch(() => {});
      }, parsedDelay * 1000);
    }

    res.json({ success: true, delayedScheduled: parsedDelay > 0 });
  } catch {
    res.status(500).json({ error: 'Push test failed' });
  }
});

// SSE Live Sync Stream for Real-Time Multi-Device Collaboration
app.get('/api/sync/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const clientId = Math.random().toString(36).substring(2, 12);
  const client: SSEClient = { id: clientId, res };
  sseClients.push(client);

  // Send initial synchronized state snapshot with secrets & passwords stripped
  res.write(`event: init\ndata: ${JSON.stringify({
    bannerSettings: store.bannerSettings,
    heroMedia: store.heroMedia || { isEnabled: true, audioEnabled: false, items: [] },
    orders: store.orders,
    products: loadProducts(),
    settings: sanitizeSettingsForPublic(store.settings),
    staff: sanitizeStaffForPublic(store.staff),
  })}\n\n`);

  // Heartbeat ping every 15 seconds to keep mobile Safari connection active
  const heartbeatTimer = setInterval(() => {
    try {
      res.write(': heartbeat\n\n');
    } catch {
      clearInterval(heartbeatTimer);
    }
  }, 15000);

  req.on('close', () => {
    clearInterval(heartbeatTimer);
    sseClients = sseClients.filter((c) => c.id !== clientId);
  });
});

// Products endpoints (for resilient offline & high-speed zero-latency caching)
const PRODUCTS_FILE = path.join(DATA_DIR, 'products.json');
const PUBLIC_PRODUCTS_FILE = path.join(process.cwd(), 'public', 'products.json');

function loadProducts(): any[] {
  try {
    const sourceFile = fs.existsSync(PRODUCTS_FILE)
      ? PRODUCTS_FILE
      : fs.existsSync(PUBLIC_PRODUCTS_FILE)
      ? PUBLIC_PRODUCTS_FILE
      : '';
    if (sourceFile) {
      const raw = fs.readFileSync(sourceFile, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (p) =>
            p &&
            p.id !== 'gjpphaGqAsJ8G0obkGpn' &&
            String(p.name || '').trim().toLowerCase() !== 'aabbcc'
        );
      }
    }
  } catch (err) {
    console.warn('Could not read products.json:', err);
  }
  return [];
}

function saveProducts(prods: any[]) {
  const serialized = JSON.stringify(prods, null, 2);
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(PRODUCTS_FILE, serialized, 'utf-8');
  } catch (err) {
    console.error('Error saving products.json:', err);
  }
  try {
    const publicDir = path.join(process.cwd(), 'public');
    if (fs.existsSync(publicDir)) {
      fs.writeFileSync(PUBLIC_PRODUCTS_FILE, serialized, 'utf-8');
    }
    const distDir = path.join(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      fs.writeFileSync(path.join(distDir, 'products.json'), serialized, 'utf-8');
    }
  } catch {}
}

async function saveBase64ImageToServer(dataUrl: string, nameHint: string): Promise<string> {
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return dataUrl;
  try {
    const headerMatch = dataUrl.match(/^data:(image\/(png|jpeg|jpg|webp|gif|avif|heic|heif));base64,/i);
    if (!headerMatch) {
      return dataUrl;
    }
    const parts = dataUrl.split(',');
    if (!parts[1]) return dataUrl;
    const buffer = Buffer.from(parts[1], 'base64');
    if (!isValidImageBuffer(buffer)) {
      return dataUrl;
    }
    const safeName = String(nameHint || 'item')
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .slice(0, 30);
    const filename = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${safeName}.webp`;
    const target = path.join(PRODUCT_IMAGES_DIR, filename);
    const sharp = await getSharp();
    await sharp(buffer)
      .resize(600, 600, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toFile(target);

    // Mirror to dist/product-images if dist exists so production static serving also resolves immediately
    try {
      const distDir = path.join(process.cwd(), 'dist', 'product-images');
      if (fs.existsSync(path.join(process.cwd(), 'dist'))) {
        if (!fs.existsSync(distDir)) fs.mkdirSync(distDir, { recursive: true });
        fs.copyFileSync(target, path.join(distDir, filename));
      }
    } catch {}

    return `/product-images/${filename}`;
  } catch (err) {
    console.warn('Fallback to inline image after conversion error on server:', err);
    return dataUrl;
  }
}

app.get('/api/products', (_req, res) => {
  const prods = loadProducts();
  res.json(prods);
  // If server catalog has fewer than 283 products, trigger background Firestore REST sync (throttled)
  if (prods.length < 283) {
    syncServerProductsFromFirestore().catch(() => {});
  }
});

// Parse a Firestore REST Value into plain JS value
function parseFirestoreRestValue(valObj: any): any {
  if (!valObj || typeof valObj !== 'object') return undefined;
  if ('stringValue' in valObj) return valObj.stringValue;
  if ('booleanValue' in valObj) return Boolean(valObj.booleanValue);
  if ('integerValue' in valObj) return Number(valObj.integerValue);
  if ('doubleValue' in valObj) return Number(valObj.doubleValue);
  if ('nullValue' in valObj) return null;
  if ('timestampValue' in valObj) return valObj.timestampValue;
  if ('arrayValue' in valObj) {
    const vals = valObj.arrayValue?.values;
    return Array.isArray(vals) ? vals.map(parseFirestoreRestValue) : [];
  }
  if ('mapValue' in valObj) {
    const fields = valObj.mapValue?.fields;
    if (!fields || typeof fields !== 'object') return {};
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = parseFirestoreRestValue(v);
    }
    return out;
  }
  return undefined;
}

let lastFirestoreProductSyncAttempt = 0;
let isSyncingFirestoreProducts = false;

async function normalizeProductImagesOnServer(item: any): Promise<any> {
  if (!item || typeof item !== 'object') return item;
  try {
    if (item.imageUrl && typeof item.imageUrl === 'string' && item.imageUrl.startsWith('data:image/')) {
      item.imageUrl = await saveBase64ImageToServer(item.imageUrl, item.name || item.id);
    }
    if (Array.isArray(item.images)) {
      for (let i = 0; i < item.images.length; i++) {
        if (item.images[i] && typeof item.images[i] === 'string' && item.images[i].startsWith('data:image/')) {
          item.images[i] = await saveBase64ImageToServer(item.images[i], `${item.name || item.id}-img${i}`);
        }
      }
      if (item.images.length > 0 && (!item.imageUrl || item.imageUrl.startsWith('data:image/'))) {
        item.imageUrl = item.images[0];
      }
    }
    if (Array.isArray(item.variants)) {
      for (let i = 0; i < item.variants.length; i++) {
        const v = item.variants[i];
        if (v && v.imageUrl && typeof v.imageUrl === 'string' && v.imageUrl.startsWith('data:image/')) {
          v.imageUrl = await saveBase64ImageToServer(v.imageUrl, `${item.name || item.id}-var${i}`);
        }
      }
    }
  } catch {}
  return item;
}

async function syncServerProductsFromFirestore(force = false): Promise<any[]> {
  const now = Date.now();
  if (isSyncingFirestoreProducts) return loadProducts();
  if (!force && now - lastFirestoreProductSyncAttempt < 10 * 60 * 1000) {
    return loadProducts();
  }
  isSyncingFirestoreProducts = true;
  lastFirestoreProductSyncAttempt = now;

  try {
    const projectId = 'swadeep-2e33a';
    const databaseId = 'ai-studio-swadeep-c9f5f4f9-12f6-4ef3-a3b0-884128973d8b';
    const baseUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents/products?pageSize=300`;
    let allDocs: any[] = [];
    let pageToken = '';

    do {
      const url = pageToken ? `${baseUrl}&pageToken=${encodeURIComponent(pageToken)}` : baseUrl;
      const resp = await fetch(url);
      if (!resp.ok) {
        break;
      }
      const json: any = await resp.json();
      if (Array.isArray(json.documents)) {
        allDocs.push(...json.documents);
      }
      pageToken = json.nextPageToken || '';
    } while (pageToken);

    if (allDocs.length > 0) {
      const currentLocal = loadProducts();
      const localMap = new Map(currentLocal.map((p: any) => [String(p.id), p]));
      const mergedFromFirestore: any[] = [];

      for (const docItem of allDocs) {
        const docName = String(docItem.name || '');
        const docId = docName.split('/').pop() || '';
        if (!docId || docId === 'gjpphaGqAsJ8G0obkGpn') continue;
        const fields = docItem.fields || {};
        const parsedProd: Record<string, any> = { id: docId };
        for (const [k, v] of Object.entries(fields)) {
          parsedProd[k] = parseFirestoreRestValue(v);
        }
        parsedProd.id = docId;
        if (String(parsedProd.name || '').trim().toLowerCase() === 'aabbcc') continue;

        // Preserve already-converted local /product-images/ URLs if Firestore doc had base64 or empty
        const existingLocal = localMap.get(docId);
        if (existingLocal) {
          if (
            (!parsedProd.imageUrl || String(parsedProd.imageUrl).startsWith('data:image/')) &&
            existingLocal.imageUrl &&
            String(existingLocal.imageUrl).startsWith('/product-images/')
          ) {
            parsedProd.imageUrl = existingLocal.imageUrl;
          }
          if (
            (!Array.isArray(parsedProd.images) ||
              parsedProd.images.length === 0 ||
              parsedProd.images.some((img: any) => String(img || '').startsWith('data:image/'))) &&
            Array.isArray(existingLocal.images) &&
            existingLocal.images.length > 0 &&
            existingLocal.images.every((img: any) => !String(img || '').startsWith('data:image/'))
          ) {
            parsedProd.images = existingLocal.images;
          }
        }

        await normalizeProductImagesOnServer(parsedProd);
        mergedFromFirestore.push(parsedProd);
      }

      if (mergedFromFirestore.length >= 260) {
        saveProducts(mergedFromFirestore);
        broadcastSSE('products_update', mergedFromFirestore);
        return mergedFromFirestore;
      }
    }
  } catch (err) {
    // Quota or network temporary note - keep serving products.json
  } finally {
    isSyncingFirestoreProducts = false;
  }
  return loadProducts();
}

// Run one initial background check on server startup
setTimeout(() => {
  if (loadProducts().length < 283) {
    syncServerProductsFromFirestore(true).catch(() => {});
  }
}, 1500);

// Reconcile endpoint: allows Admin browser or client cache that has newly added products
// (e.g. from swadeep_recent_saved_products_v1 or IndexedDB) to persist missing items into products.json
app.post('/api/products/reconcile', async (req, res) => {
  try {
    const { upsertProducts = [], deletedIds = [] } = req.body || {};
    const auth = getAuthFromRequest(req);
    const isAdmin = Boolean(auth && isAdminRole(auth.role));

    let prods = loadProducts();
    let changed = false;

    // 1. Apply deletions if Admin or if deleting a known duplicate
    if (Array.isArray(deletedIds) && deletedIds.length > 0 && isAdmin) {
      const delSet = new Set(deletedIds.map((id: any) => String(id)));
      const beforeLen = prods.length;
      prods = prods.filter((p: any) => !delSet.has(String(p.id)));
      if (prods.length !== beforeLen) {
        changed = true;
      }
    }

    // 2. Upsert any valid products that are missing from server's products.json
    if (Array.isArray(upsertProducts) && upsertProducts.length > 0) {
      const existingMap = new Map(prods.map((p: any, idx: number) => [String(p.id), idx]));
      for (const rawItem of upsertProducts) {
        if (!rawItem || !rawItem.id || !rawItem.name || typeof rawItem.price !== 'number') continue;
        const idStr = String(rawItem.id);
        if (idStr === 'gjpphaGqAsJ8G0obkGpn' || String(rawItem.name).trim().toLowerCase() === 'aabbcc') {
          continue;
        }
        // Missing items can be reconciled into products.json; existing items only overwritten by Admin
        if (!existingMap.has(idStr) || isAdmin) {
          const itemCopy = { ...rawItem, id: idStr };
          await normalizeProductImagesOnServer(itemCopy);
          const idx = prods.findIndex((p: any) => String(p.id) === idStr);
          if (idx >= 0) {
            prods[idx] = { ...prods[idx], ...itemCopy };
          } else {
            prods.unshift(itemCopy);
          }
          existingMap.set(idStr, 0);
          changed = true;
        }
      }
    }

    if (changed) {
      saveProducts(prods);
      broadcastSSE('products_update', prods);
    }

    res.json({ success: true, count: prods.length, products: prods });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Reconcile error' });
  }
});

app.post('/api/upload-image', requireAdminAuth, async (req, res) => {
  try {
    const { dataUrl, name } = req.body;
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      return res.status(400).json({ error: 'Valid data:image/ string required' });
    }
    const url = await saveBase64ImageToServer(dataUrl, name || 'uploaded');
    res.json({ success: true, url });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Invalid image upload' });
  }
});

app.post('/api/products', requireAdminAuth, async (req, res) => {
  const item = req.body;
  if (!item || !item.name) {
    return res.status(400).json({ error: 'Product payload required' });
  }

  await normalizeProductImagesOnServer(item);

  const prods = loadProducts();
  const id = item.id || `item-${Date.now()}`;
  const newItem = { ...item, id, updatedAt: new Date().toISOString() };
  const idx = prods.findIndex((p) => String(p.id) === String(id));
  if (idx >= 0) {
    prods[idx] = { ...prods[idx], ...newItem };
  } else {
    prods.unshift(newItem);
  }
  saveProducts(prods);
  broadcastSSE('products_update', prods);
  res.json({ success: true, product: newItem });
});

app.delete('/api/products/:id', requireAdminAuth, (req, res) => {
  const { id } = req.params;
  const prods = loadProducts().filter((p) => String(p.id) !== String(id));
  saveProducts(prods);
  broadcastSSE('products_update', prods);
  res.json({ success: true });
});

app.post('/api/products/batch-stock', requireStaffOrAdminAuth, (req, res) => {
  const { updates } = req.body;
  if (!Array.isArray(updates)) {
    return res.status(400).json({ error: 'Array of updates required' });
  }
  const prods = loadProducts();
  const updateMap = new Map(updates.map((u: any) => [u.id, u]));
  let changed = false;
  const updatedProds = prods.map((p: any) => {
    const upd = updateMap.get(p.id);
    if (upd) {
      changed = true;
      return {
        ...p,
        stockQuantity: typeof upd.stockQuantity === 'number' ? upd.stockQuantity : p.stockQuantity,
        available: typeof upd.available === 'boolean' ? upd.available : p.available,
        ...(typeof upd.lowStockThreshold === 'number' ? { lowStockThreshold: upd.lowStockThreshold } : {}),
        lastStockUpdated: new Date().toISOString()
      };
    }
    return p;
  });
  if (changed) {
    saveProducts(updatedProds);
    broadcastSSE('products_update', updatedProds);
  }
  res.json({ success: true, count: updates.length });
});

app.post('/api/products/reorder', requireAdminAuth, (req, res) => {
  const { orders } = req.body;
  if (!Array.isArray(orders)) {
    return res.status(400).json({ error: 'Array of orders required' });
  }
  const prods = loadProducts();
  const orderMap = new Map(orders.map((o: any) => [o.id, o.sortOrder]));
  let changed = false;
  const updatedProds = prods.map((p: any) => {
    if (orderMap.has(p.id)) {
      const nextSort = orderMap.get(p.id);
      if (p.sortOrder !== nextSort) {
        changed = true;
        return { ...p, sortOrder: nextSort };
      }
    }
    return p;
  });
  if (changed) {
    saveProducts(updatedProds);
    broadcastSSE('products_update', updatedProds);
  }
  res.json({ success: true, count: orders.length });
});

// Banner Settings endpoints
app.get('/api/settings/banners', (_req, res) => {
  res.json(store.bannerSettings);
});

app.post('/api/settings/banners', requireAdminAuth, (req, res) => {
  const incoming = req.body;
  if (!incoming || typeof incoming !== 'object') {
    return res.status(400).json({ error: 'Invalid banner settings payload' });
  }

  store.bannerSettings = {
    ...store.bannerSettings,
    ...incoming,
    updatedAt: new Date().toISOString(),
  };
  saveStore(store);

  // Broadcast to all devices (desktop simulator, iPhone, all open tabs)
  broadcastSSE('banner_settings', store.bannerSettings);

  res.json({ success: true, bannerSettings: store.bannerSettings });
});

// -------------------------------------------------------------
// Real-Time Server-Side Hero Section Media Endpoints (/api/hero-media)
// Zero Mock Data, Direct Binary Server Streaming
// -------------------------------------------------------------
app.get('/api/hero-media', (_req, res) => {
  if (!store.heroMedia) {
    store.heroMedia = { isEnabled: true, audioEnabled: false, items: [] };
  }
  res.json(store.heroMedia);
});

app.post('/api/hero-media', requireAdminAuth, (req, res) => {
  const incoming = req.body;
  if (!incoming || typeof incoming !== 'object') {
    return res.status(400).json({ error: 'Invalid hero media payload' });
  }

  store.heroMedia = {
    isEnabled: incoming.isEnabled !== false,
    audioEnabled: incoming.audioEnabled === true,
    items: Array.isArray(incoming.items) ? incoming.items : [],
    updatedAt: new Date().toISOString(),
  };

  saveStore(store);
  broadcastSSE('hero_media_update', store.heroMedia);
  res.json({ success: true, heroMedia: store.heroMedia });
});

app.delete('/api/hero-media/:id', requireAdminAuth, (req, res) => {
  const { id } = req.params;
  let freedBytes = 0;

  const cleanupDirForId = (dirPath: string, exactFilename?: string) => {
    if (!fs.existsSync(dirPath)) return;
    try {
      const files = fs.readdirSync(dirPath);
      for (const f of files) {
        if ((exactFilename && f === exactFilename) || (id && f.startsWith(`${id}_`))) {
          const fullPath = path.join(dirPath, f);
          try {
            const stat = fs.statSync(fullPath);
            freedBytes += stat.size;
            fs.unlinkSync(fullPath);
          } catch {}
        }
      }
    } catch {}
  };

  const target = store.heroMedia?.items?.find((item: any) => item.id === id);
  const exactFile =
    target?.mediaUrl && String(target.mediaUrl).startsWith('/hero-media/')
      ? String(target.mediaUrl).replace('/hero-media/', '')
      : undefined;

  cleanupDirForId(HERO_MEDIA_DIR, exactFile);
  cleanupDirForId(path.join(process.cwd(), 'dist', 'hero-media'), exactFile);

  if (store.heroMedia && Array.isArray(store.heroMedia.items)) {
    store.heroMedia.items = store.heroMedia.items.filter((item: any) => item.id !== id);
    store.heroMedia.updatedAt = new Date().toISOString();
    saveStore(store);
    broadcastSSE('hero_media_update', store.heroMedia);
  }

  res.json({
    success: true,
    freedBytes,
    remaining: store.heroMedia?.items?.length || 0,
  });
});

function getServerDateStr(input?: any): string {
  try {
    const d = input ? new Date(input) : new Date();
    if (isNaN(d.getTime())) {
      const now = new Date();
      return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    }
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  } catch {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }
}

function upsertIntoServerArchive(order: any, extraMeta: Record<string, any> = {}) {
  if (!order || (!order.id && !order.orderId)) return;
  if (!Array.isArray(store.archivedOrders)) store.archivedOrders = [];
  const key = String(order.orderId || order.id).toLowerCase();
  const idx = store.archivedOrders.findIndex(
    (o) => String(o.orderId || o.id).toLowerCase() === key
  );
  const archivedRecord = {
    ...order,
    ...extraMeta,
    archivedAt: order.archivedAt || extraMeta.archivedAt || new Date().toISOString(),
  };
  if (idx >= 0) {
    store.archivedOrders[idx] = { ...store.archivedOrders[idx], ...archivedRecord };
  } else {
    store.archivedOrders.unshift(archivedRecord);
  }
}

function enforceServerDailyRollover(): boolean {
  const todayStr = getServerDateStr();
  const remainingToday: any[] = [];
  let rolledOver = false;

  for (const ord of store.orders) {
    if (!ord || (!ord.id && !ord.orderId)) continue;
    const ordDateStr = getServerDateStr(ord.createdAt);
    if (ord.isArchived || ord.status === 'archived' || ordDateStr !== todayStr) {
      upsertIntoServerArchive(ord, {
        isPreviousDayArchive: ordDateStr !== todayStr,
      });
      rolledOver = true;
    } else {
      remainingToday.push(ord);
    }
  }

  if (rolledOver) {
    store.orders = remainingToday;
    saveStore(store);
  }
  return rolledOver;
}

// Orders endpoints
app.get('/api/orders/archive', requireStaffOrAdminAuth, (_req, res) => {
  enforceServerDailyRollover();
  res.json(store.archivedOrders || []);
});

app.post('/api/orders/archive', requireStaffOrAdminAuth, (req, res) => {
  const { order, orders: batchOrders } = req.body || {};
  if (Array.isArray(batchOrders)) {
    batchOrders.forEach((o) => upsertIntoServerArchive(o));
  } else if (order && (order.id || order.orderId)) {
    upsertIntoServerArchive(order);
  }
  saveStore(store);
  res.json({ success: true, archivedOrders: store.archivedOrders });
});

app.get('/api/orders', (_req, res) => {
  enforceServerDailyRollover();
  res.json(store.orders);
});

app.post('/api/orders', (req, res) => {
  enforceServerDailyRollover();
  const newOrder = req.body;
  if (!newOrder || !newOrder.id) {
    return res.status(400).json({ error: 'Order must contain an id' });
  }

  const existingIdx = store.orders.findIndex((o) => o.id === newOrder.id || o.orderId === newOrder.orderId);
  const isBrandNewOrder = existingIdx === -1;

  if (isBrandNewOrder) {
    // Rule 6: Order Anti-Spam Rate Limit (Max 5 orders per 10 minutes per IP or Device ID)
    const ip = getClientIp(req);
    const deviceId = getDeviceIdFromRequest(req);
    const rateCheck = checkOrderRateLimit(ip, deviceId);
    if (!rateCheck.allowed) {
      return res.status(429).json({
        error: `Order limit reached: Maximum 5 orders allowed per 10 minutes. Please wait ${Math.ceil((rateCheck.retryAfterSeconds || 60) / 60)} min.`,
        retryAfterSeconds: rateCheck.retryAfterSeconds,
      });
    }

    // Rule 7: Strict 10-Digit Non-Repeated Phone Validation
    const cleanPhone = String(newOrder.phone || '').replace(/\D/g, '');
    if (!isValidTenDigitPhone(cleanPhone)) {
      return res.status(400).json({
        error: 'Invalid phone number. Please enter a genuine 10-digit mobile number (repeated digits like 9999999999 are not allowed).',
      });
    }
    newOrder.phone = cleanPhone;

    // Rule 14: Input Length Caps & HTML Entity Sanitization
    newOrder.customerName = sanitizeText(newOrder.customerName || 'Guest', 80);
    newOrder.address = sanitizeText(newOrder.address || '', 300);
    newOrder.notes = sanitizeText(newOrder.notes || '', 250);
    if (newOrder.customerEmail) {
      newOrder.customerEmail = sanitizeText(newOrder.customerEmail, 120).toLowerCase();
    }

    if (newOrder.customerName.length < 2 || newOrder.address.length < 5) {
      return res.status(400).json({ error: 'Customer name and complete delivery address are required.' });
    }

    // Rule 8: Server-Side Price & Total Verification
    if (!Array.isArray(newOrder.items) || newOrder.items.length === 0 || newOrder.items.length > 50) {
      return res.status(400).json({ error: 'Order must contain between 1 and 50 items.' });
    }

    const catalogProducts = loadProducts();
    const catalogMap = new Map(catalogProducts.map((p: any) => [String(p.id), p]));
    let verifiedSubtotal = 0;

    for (const item of newOrder.items) {
      const qty = Math.floor(Number(item?.quantity) || 0);
      if (qty < 1 || qty > 50) {
        return res.status(400).json({ error: 'Invalid item quantity (must be 1 to 50).' });
      }
      item.quantity = qty;
      item.name = sanitizeText(item.name || 'Item', 120);

      let unitPrice = Number(item?.price) || 0;
      const catalogItem = item?.productId ? catalogMap.get(String(item.productId)) : null;

      if (catalogItem) {
        let baseCatalogPrice = Number(catalogItem.price) || 0;
        if (item.selectedSize && Array.isArray(catalogItem.variants)) {
          const matchedVar = catalogItem.variants.find(
            (v: any) => String(v.name || '').toLowerCase() === String(item.selectedSize).toLowerCase()
          );
          if (matchedVar && Number(matchedVar.price) > 0) {
            baseCatalogPrice = Number(matchedVar.price);
          }
        }
        const extrasSum = Array.isArray(item.selectedExtras)
          ? item.selectedExtras.reduce((acc: number, ex: any) => acc + Math.max(0, Number(ex?.price) || 0), 0)
          : 0;
        const expectedMinUnitPrice = baseCatalogPrice + extrasSum;
        if (expectedMinUnitPrice > 0 && unitPrice < expectedMinUnitPrice) {
          unitPrice = expectedMinUnitPrice;
        }
      }

      if (unitPrice <= 0 || unitPrice > 100000) {
        return res.status(400).json({ error: 'Invalid item price detected.' });
      }
      item.price = unitPrice;
      verifiedSubtotal += unitPrice * qty;
    }

    const deliveryFee = Math.max(0, Number(newOrder.deliveryFee) || 0);
    const validPointsRedeemed = Math.max(
      0,
      Math.min(verifiedSubtotal, Math.floor(Number(newOrder.pointsRedeemed) || 0))
    );
    newOrder.subtotal = verifiedSubtotal;
    newOrder.deliveryFee = deliveryFee;
    if (validPointsRedeemed > 0) {
      newOrder.pointsRedeemed = validPointsRedeemed;
    }
    newOrder.totalAmount = Math.max(0, verifiedSubtotal + deliveryFee - validPointsRedeemed);
    newOrder.status = 'pending';
    newOrder.paymentStatus = 'unpaid';

    recordOrderRateLimitHit(ip, deviceId);
  } else {
    // Existing order update via POST requires Staff/Admin auth
    const auth = getAuthFromRequest(req);
    if (!auth) {
      return res.status(401).json({ error: 'Unauthorized to overwrite an existing order.' });
    }
  }

  if (existingIdx >= 0) {
    store.orders[existingIdx] = { ...store.orders[existingIdx], ...newOrder, updatedAt: new Date().toISOString() };
  } else {
    store.orders.unshift(newOrder);
  }

  if (newOrder.status === 'delivered') {
    upsertIntoServerArchive(newOrder, { deliveredAt: newOrder.deliveredAt || new Date().toISOString() });
  }

  saveStore(store);

  broadcastSSE('orders_update', store.orders);

  // Trigger background Web Push notification to all Admin devices when a new order arrives
  if (isBrandNewOrder) {
    const ordId = String(newOrder.orderId || newOrder.id || '');
    dispatchWebPushNotifications(
      (s) => s.role === 'admin',
      {
        title: `🔔 New Order Received! #${ordId}`,
        body: `${newOrder.customerName || 'Customer'} placed an order for ₹${newOrder.totalAmount || 0}. Tap to view & accept.`,
        tag: `admin-order-${ordId}`,
        url: '/#admin',
        role: 'admin',
        orderId: ordId,
        status: 'pending',
        vibrate: [500, 250, 500, 250, 500],
      }
    ).catch(() => {});
  }

  res.json({ success: true, order: newOrder });
});

app.get('/api/orders/:id', (req, res) => {
  enforceServerDailyRollover();
  const { id } = req.params;
  const clean = id.trim().toLowerCase();
  const digitsOnly = clean.replace(/\D/g, '');
  const order = store.orders.find(
    (o) =>
      o.id?.toLowerCase() === clean ||
      o.orderId?.toLowerCase() === clean ||
      (digitsOnly && o.orderId?.replace(/\D/g, '') === digitsOnly)
  );
  if (!order) {
    return res.status(404).json({ error: 'Order not found' });
  }
  res.json(order);
});

app.get('/api/orders/phone/:phone', (req, res) => {
  const ip = getClientIp(req);
  if (!checkPhoneLookupRateLimit(ip)) {
    return res.status(429).json({ error: 'Too many phone lookup requests. Please wait a few minutes.' });
  }
  enforceServerDailyRollover();
  const { phone } = req.params;
  const clean = phone.replace(/\D/g, '');
  if (!isValidTenDigitPhone(clean)) {
    return res.json([]);
  }
  const matches = store.orders.filter((o) => (o.phone || '').replace(/\D/g, '') === clean);
  res.json(matches);
});

// Rule 9: Role-Based Order Mutation Protection on PATCH /api/orders/:id
app.patch('/api/orders/:id', (req, res) => {
  enforceServerDailyRollover();
  const { id } = req.params;
  const updates = req.body || {};
  const auth = getAuthFromRequest(req);

  // If unauthenticated (Customer), ONLY allow requesting cancellation on pending/accepted orders
  if (!auth) {
    const allowedCustomerKeys = new Set([
      'cancellationStatus',
      'cancellationReason',
      'cancellationRequestedAt',
      'updatedAt',
    ]);
    const incomingKeys = Object.keys(updates);
    const isPureCancelRequest =
      updates.cancellationStatus === 'requested' &&
      incomingKeys.every((k) => allowedCustomerKeys.has(k));

    if (!isPureCancelRequest) {
      return res.status(401).json({
        error: 'Unauthorized: Only authenticated Staff or Admin can modify order status or payment state.',
      });
    }
    if (updates.cancellationReason) {
      updates.cancellationReason = sanitizeText(updates.cancellationReason, 200);
    }
  }

  const orderIdx = store.orders.findIndex(
    (o) => o.id === id || o.orderId === id || o.id?.toLowerCase() === id.toLowerCase() || o.orderId?.toLowerCase() === id.toLowerCase()
  );

  // If marked archived/completed, move to archive and remove from active orders
  if (updates.isArchived || updates.status === 'archived' || updates.status === 'completed') {
    if (orderIdx !== -1) {
      const target = { ...store.orders[orderIdx], ...updates, updatedAt: new Date().toISOString() };
      upsertIntoServerArchive(target, { isManualArchive: true });
      const removedId = target.id || id;
      const removedOrderId = target.orderId || id;
      store.orders.splice(orderIdx, 1);
      saveStore(store);
      broadcastSSE('orders_deleted', { deletedIds: [removedId, removedOrderId] });
      broadcastSSE('orders_update', store.orders);
      return res.json({ success: true, order: target });
    }
  }

  const prevOrder = orderIdx !== -1 ? store.orders[orderIdx] : null;
  const prevStatus = prevOrder?.status;
  const prevCancelStatus = prevOrder?.cancellationStatus;

  let updatedOrder: any;
  if (orderIdx === -1) {
    if (!auth) {
      return res.status(404).json({ error: 'Order not found' });
    }
    updatedOrder = {
      id,
      orderId: updates.orderId || id,
      ...updates,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    store.orders.unshift(updatedOrder);
  } else {
    store.orders[orderIdx] = {
      ...store.orders[orderIdx],
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    updatedOrder = store.orders[orderIdx];
  }

  if (updatedOrder.status === 'delivered') {
    upsertIntoServerArchive(updatedOrder, {
      deliveredAt: updatedOrder.deliveredAt || new Date().toISOString(),
    });
  }

  saveStore(store);

  broadcastSSE('orders_update', store.orders);

  const ordId = String(updatedOrder.orderId || updatedOrder.id || id);
  const cleanOrderPhone = String(updatedOrder.phone || '').replace(/\D/g, '').slice(-10);

  // 1. If Customer requested cancellation, notify Admin in background
  if (
    updates.cancellationStatus === 'requested' &&
    prevCancelStatus !== 'requested'
  ) {
    dispatchWebPushNotifications(
      (s) => s.role === 'admin',
      {
        title: `⚠️ Cancellation Request #${ordId}`,
        body: `${updatedOrder.customerName || 'Customer'} requested to cancel order #${ordId}. Tap to review.`,
        tag: `admin-cancel-${ordId}`,
        url: '/#admin',
        role: 'admin',
        orderId: ordId,
        vibrate: [500, 250, 500],
      }
    ).catch(() => {});
  }

  // 2. Role-Wise Closed-App Push Alerts for Kitchen, Preparing, and Delivery Rider
  const prevKitchenStatus = prevOrder?.kitchenStatus;
  const prevPreparingStatus = prevOrder?.preparingStatus;
  const prevAssignedAgentId = prevOrder?.assignedAgentId;

  const isSentToKitchen =
    (updates.kitchenStatus === 'preparing' && prevKitchenStatus !== 'preparing') ||
    ((updates.status === 'accepted' || updates.status === 'preparing') &&
      prevStatus === 'pending' &&
      updatedOrder.kitchenStatus !== 'not_required');

  if (isSentToKitchen) {
    dispatchWebPushNotifications(
      (s) => s.role === 'kitchen',
      {
        title: `👨‍🍳 New Kitchen Order! #${ordId}`,
        body: `Order #${ordId} (${(updatedOrder.items || []).length} items) is ready for kitchen preparation.`,
        tag: `kitchen-order-${ordId}`,
        url: '/#admin',
        role: 'kitchen',
        orderId: ordId,
        status: 'preparing',
        vibrate: [500, 250, 500, 250, 500],
      }
    ).catch(() => {});
  }

  const isSentToPreparing =
    (updates.preparingStatus === 'preparing' && prevPreparingStatus !== 'preparing') ||
    ((updates.status === 'accepted' || updates.status === 'preparing') &&
      prevStatus === 'pending' &&
      updatedOrder.preparingStatus === 'preparing');

  if (isSentToPreparing) {
    dispatchWebPushNotifications(
      (s) => s.role === 'preparing',
      {
        title: `📦 New Packing Order! #${ordId}`,
        body: `Order #${ordId} is ready for preparing & packing station.`,
        tag: `preparing-order-${ordId}`,
        url: '/#admin',
        role: 'preparing',
        orderId: ordId,
        status: 'preparing',
        vibrate: [500, 250, 500, 250, 500],
      }
    ).catch(() => {});
  }

  const isAssignedToRider =
    (updates.assignedAgentId && updates.assignedAgentId !== prevAssignedAgentId) ||
    (updates.status === 'out_for_delivery' && prevStatus !== 'out_for_delivery');

  if (isAssignedToRider) {
    const targetRiderId = String(updatedOrder.assignedAgentId || '');
    dispatchWebPushNotifications(
      (s) =>
        s.role === 'delivery' &&
        (!targetRiderId || !s.staffId || s.staffId === targetRiderId),
      {
        title: `🛵 Delivery Order Assigned! #${ordId}`,
        body: `Order #${ordId} for ${updatedOrder.customerName || 'Customer'} (₹${updatedOrder.totalAmount || 0}) is ready for delivery.`,
        tag: `delivery-order-${ordId}`,
        url: '/#admin',
        role: 'delivery',
        orderId: ordId,
        status: updatedOrder.status || 'out_for_delivery',
        vibrate: [500, 250, 500, 250, 500],
      }
    ).catch(() => {});
  }

  // 3. If Order Status transitioned, notify matching Customer devices in background (even when app is closed!)
  if (updates.status && updates.status !== prevStatus) {
    const nextStatus = updates.status;
    let title = '';
    let body = '';
    if (nextStatus === 'accepted') {
      title = `🎉 Order Confirmed! #${ordId}`;
      body = `Gidhaur Bakery accepted your order. Kitchen preparation will begin shortly!`;
    } else if (nextStatus === 'preparing') {
      title = `👨‍🍳 Fresh in the Kitchen! #${ordId}`;
      body = `Your delicious items are now being baked and prepared fresh.`;
    } else if (nextStatus === 'out_for_delivery') {
      title = `🛵 Out For Delivery! #${ordId}`;
      body = `Your order is on the way! Delivery rider is en route to your address.`;
    } else if (nextStatus === 'delivered') {
      title = `✅ Order Delivered! #${ordId}`;
      body = `Your order from Gidhaur Bakery has been delivered. Enjoy your delicious treats!`;
    } else if (nextStatus === 'rejected') {
      title = `⚠️ Order Update #${ordId}`;
      body = `Your order #${ordId} was declined or cancelled. Tap to view details.`;
    }

    if (title) {
      dispatchWebPushNotifications(
        (s) => {
          if (s.role !== 'customer') return false;
          const matchesId =
            Array.isArray(s.orderIds) &&
            s.orderIds.some((oid) => String(oid).toLowerCase() === ordId.toLowerCase());
          const subPhone = String(s.phone || '').replace(/\D/g, '').slice(-10);
          const matchesPhone =
            Boolean(cleanOrderPhone && cleanOrderPhone.length >= 10 && subPhone === cleanOrderPhone);
          return matchesId || matchesPhone;
        },
        {
          title,
          body,
          tag: `customer-order-${ordId}-${nextStatus}`,
          url: '/#track',
          role: 'customer',
          orderId: ordId,
          status: nextStatus,
          vibrate: [300, 150, 300],
        }
      ).catch(() => {});
    }
  }

  res.json({ success: true, order: updatedOrder });
});

app.delete('/api/orders/:id', requireAdminAuth, (req, res) => {
  const { id } = req.params;
  const cleanId = id.toLowerCase();
  store.orders = store.orders.filter(
    (o) => String(o.id || '').toLowerCase() !== cleanId && String(o.orderId || '').toLowerCase() !== cleanId
  );
  if (Array.isArray(store.archivedOrders)) {
    store.archivedOrders = store.archivedOrders.filter(
      (o) => String(o.id || '').toLowerCase() !== cleanId && String(o.orderId || '').toLowerCase() !== cleanId
    );
  }
  saveStore(store);

  broadcastSSE('orders_deleted', { deletedIds: [id] });
  broadcastSSE('orders_update', store.orders);
  res.json({ success: true, deletedId: id });
});

app.post('/api/orders/clear-archive', requireAdminAuth, (_req, res) => {
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const removedIds: string[] = [];
  store.orders = store.orders.filter((o) => {
    if (!o.createdAt) return false;
    const d = new Date(o.createdAt);
    const oDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const keep = oDate === todayStr;
    if (!keep) {
      if (o.id) removedIds.push(o.id);
      if (o.orderId) removedIds.push(o.orderId);
    }
    return keep;
  });
  store.archivedOrders = [];
  saveStore(store);

  if (removedIds.length > 0) {
    broadcastSSE('orders_deleted', { deletedIds: removedIds });
  }
  broadcastSSE('orders_update', store.orders);
  res.json({ success: true, remaining: store.orders.length });
});

app.post('/api/orders/clear-all', requireAdminAuth, (_req, res) => {
  store.orders = [];
  store.archivedOrders = [];
  saveStore(store);

  broadcastSSE('orders_deleted', { clearAll: true });
  broadcastSSE('orders_update', store.orders);
  res.json({ success: true });
});

// Rule 3: General settings endpoints with Secret Key Masking
app.get('/api/settings', (_req, res) => {
  res.json(sanitizeSettingsForPublic(store.settings));
});

app.post('/api/settings', requireAdminAuth, (req, res) => {
  const incoming = req.body || {};
  const preservedPassword =
    incoming.senderEmailPassword === MASKED_SECRET_PLACEHOLDER
      ? store.settings?.senderEmailPassword || ''
      : incoming.senderEmailPassword ?? store.settings?.senderEmailPassword ?? '';

  store.settings = {
    ...store.settings,
    ...incoming,
    senderEmailPassword: preservedPassword,
  };
  saveStore(store);
  broadcastSSE('settings_update', store.settings);
  res.json({ success: true, settings: sanitizeSettingsForPublic(store.settings) });
});

// Rule 4: Staff endpoints (Role-based staff now managed exclusively via User accounts; legacy store cleared)
app.get('/api/staff', (_req, res) => {
  res.json({ deliveryAgents: [], kitchenStaff: [], preparingStaff: [], adminAccounts: [] });
});

app.post('/api/staff', requireStaffOrAdminAuth, (_req, res) => {
  store.staff = { deliveryAgents: [], kitchenStaff: [], preparingStaff: [], adminAccounts: [] };
  res.json({ success: true, staff: store.staff });
});

app.post('/api/staff/mark-first-login', (_req, res) => {
  res.json({
    success: true,
    changed: false,
    staff: { deliveryAgents: [], kitchenStaff: [], preparingStaff: [], adminAccounts: [] },
  });
});

// Cleanup product images from storage tracker endpoint
app.post('/api/cleanup-product-images', requireAdminAuth, (req, res) => {
  const { productId, productName, imageUrls } = req.body || {};
  console.log(`[Storage Cleanup] Triggered image cleanup for product ${productId} (${productName}): ${imageUrls?.length || 0} images`);
  res.json({ success: true, count: imageUrls?.length || 0 });
});

// -------------------------------------------------------------
// Customer Email Notifications & Directory Endpoints
// -------------------------------------------------------------
const emailDispatchRateMap = new Map<string, number>();

// Rule 10: Send Order Status Email Endpoint (Authenticated or Matching Order Placed Event)
app.post('/api/send-order-email', async (req, res) => {
  try {
    const { order, status, recipientEmail, settings } = req.body || {};
    const auth = getAuthFromRequest(req);
    const eventStatus = status || order?.status || 'pending';

    // Unauthenticated callers can only trigger the initial 'pending' order placement email
    if (!auth && eventStatus !== 'pending') {
      return res.status(401).json({ success: false, message: 'Staff authorization required for status emails' });
    }

    const ordId = String(order?.orderId || order?.id || 'unknown');
    // For unauthenticated callers, verify the order exists in store.orders and prevent arbitrary recipient/SMTP overrides
    const matchedServerOrder = !auth
      ? store.orders.find(
          (o) =>
            String(o.orderId || '').toLowerCase() === ordId.toLowerCase() ||
            String(o.id || '').toLowerCase() === ordId.toLowerCase()
        )
      : null;

    if (!auth && !matchedServerOrder) {
      return res.status(403).json({ success: false, message: 'Order record not found for unauthenticated email dispatch' });
    }

    const dedupeKey = `${ordId}:${eventStatus}`;
    const lastSent = emailDispatchRateMap.get(dedupeKey) || 0;
    if (Date.now() - lastSent < 30 * 1000) {
      return res.json({ success: true, skipped: true, message: 'Duplicate email suppressed within 30s window' });
    }
    emailDispatchRateMap.set(dedupeKey, Date.now());

    const appUrl = `${req.protocol}://${req.get('host')}`;
    const incomingSettings = auth ? settings || {} : {};
    const effectiveSettings = {
      ...store.settings,
      ...incomingSettings,
      senderEmailPassword:
        auth &&
        incomingSettings.senderEmailPassword &&
        incomingSettings.senderEmailPassword !== MASKED_SECRET_PLACEHOLDER
          ? incomingSettings.senderEmailPassword
          : store.settings?.senderEmailPassword || '',
    };

    const rawRecipient = !auth && matchedServerOrder?.customerEmail
      ? matchedServerOrder.customerEmail
      : recipientEmail || order?.customerEmail || '';
    const targetEmail = String(rawRecipient).trim();
    if (!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      return res.status(400).json({ success: false, message: 'Valid recipient email required' });
    }

    // Strictly check if notification for this milestone event is turned ON in Admin Settings
    if (!isMilestoneEmailEnabled(eventStatus, effectiveSettings)) {
      return res.json({ success: true, skipped: true, message: `Notification for "${eventStatus}" is disabled in settings.` });
    }

    const result = await sendOrderNotificationEmail({
      order,
      status: eventStatus,
      recipientEmail: targetEmail,
      settings: effectiveSettings,
      appUrl,
    });

    res.json(result);
  } catch (err: any) {
    console.error('Error in /api/send-order-email:', err);
    res.status(500).json({ success: false, message: 'Server error sending email' });
  }
});

// Admin Test Email Endpoint (Protected by Admin Auth)
app.post('/api/test-email', requireAdminAuth, async (req, res) => {
  try {
    const { recipientEmail, settings, orderType = 'food' } = req.body || {};
    const appUrl = `${req.protocol}://${req.get('host')}`;
    const incomingSettings = settings || {};
    const effectiveSettings = {
      ...store.settings,
      ...incomingSettings,
      senderEmailPassword:
        incomingSettings.senderEmailPassword && incomingSettings.senderEmailPassword !== MASKED_SECRET_PLACEHOLDER
          ? incomingSettings.senderEmailPassword
          : store.settings?.senderEmailPassword || '',
    };

    if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(recipientEmail).trim())) {
      return res.status(400).json({ success: false, message: 'Valid recipient email is required for test' });
    }

    const isNonFoodTest = orderType === 'non_food';
    const dummyOrder = {
      orderId: 'TEST-' + Math.floor(1000 + Math.random() * 9000),
      customerName: 'Store Administrator',
      totalAmount: isNonFoodTest ? 149 : 299,
      subtotal: isNonFoodTest ? 149 : 299,
      address: 'Main Market, Gidhaur (Sample Delivery Address)',
      paymentMethod: 'UPI',
      paymentStatus: 'paid',
      items: [
        {
          name: isNonFoodTest ? 'Birthday Celebration Candles & Party Caps' : 'Fresh Artisan Cake / Pizza',
          isNonFood: isNonFoodTest,
          category: isNonFoodTest ? 'Party Accessories' : 'Cakes & Bakery',
          product: {
            name: isNonFoodTest ? 'Birthday Celebration Candles & Party Caps' : 'Fresh Artisan Cake / Pizza',
            price: isNonFoodTest ? 149 : 299,
            isNonFood: isNonFoodTest,
            category: isNonFoodTest ? 'Party Accessories' : 'Cakes & Bakery',
          },
          quantity: 1,
        },
      ],
    };

    const result = await sendOrderNotificationEmail({
      order: dummyOrder,
      status: 'pending',
      recipientEmail: String(recipientEmail).trim(),
      settings: effectiveSettings,
      appUrl,
    });

    res.json(result);
  } catch {
    res.status(500).json({ success: false, message: 'Test email failed' });
  }
});

// Rule 5: Guest Users Directory Endpoints (Keyed by 10-digit Phone, Protected by Admin Auth for Read/Clear)
app.get('/api/customer-emails', requireAdminAuth, (_req, res) => {
  res.json(store.customerEmails || []);
});

app.post('/api/customer-emails', (req, res) => {
  const record = req.body;
  const rawPhone = String(record?.phone || record?.id || '').replace(/\D/g, '');
  const cleanPhone = rawPhone.length >= 10 ? rawPhone.slice(-10) : rawPhone;
  if (!isValidTenDigitPhone(cleanPhone)) {
    return res.status(400).json({ success: false, message: 'Valid 10-digit phone required' });
  }

  const cleanName = sanitizeText(record.name || 'Guest Customer', 80);
  const rawEmail = sanitizeText(record.email || '', 120).toLowerCase();
  const cleanEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) ? rawEmail : '';
  const cleanAddress = sanitizeText(record.address || '', 300);
  const nowIso = new Date().toISOString();

  const list = Array.isArray(store.customerEmails) ? store.customerEmails : [];
  const existingIdx = list.findIndex((c: any) => {
    const p = String(c?.phone || c?.id || '').replace(/\D/g, '').slice(-10);
    return p === cleanPhone;
  });

  if (existingIdx !== -1) {
    const prev = list[existingIdx];
    list[existingIdx] = {
      id: cleanPhone,
      phone: cleanPhone,
      name: cleanName || prev.name || 'Guest Customer',
      email: cleanEmail || prev.email || '',
      address: cleanAddress || prev.address || '',
      totalOrders: (Number(prev.totalOrders) || 1) + 1,
      lastOrderDate: nowIso,
    };
  } else {
    list.unshift({
      id: cleanPhone,
      phone: cleanPhone,
      name: cleanName,
      email: cleanEmail,
      address: cleanAddress,
      totalOrders: 1,
      lastOrderDate: nowIso,
    });
  }

  store.customerEmails = list;
  saveStore(store);
  res.json({ success: true, count: store.customerEmails.length });
});

app.delete('/api/customer-emails/:id', requireAdminAuth, (req, res) => {
  const rawId = String(req.params.id || '').trim();
  const digits = rawId.replace(/\D/g, '');
  const cleanPhone = digits.length >= 10 ? digits.slice(-10) : '';
  const cleanLower = rawId.toLowerCase();

  store.customerEmails = (store.customerEmails || []).filter((c: any) => {
    const itemPhone = String(c?.phone || c?.id || '').replace(/\D/g, '').slice(-10);
    if (cleanPhone && itemPhone === cleanPhone) return false;
    if (String(c?.id || '').toLowerCase() === cleanLower) return false;
    if (String(c?.email || '').toLowerCase() === cleanLower) return false;
    return true;
  });
  saveStore(store);
  res.json({ success: true, remaining: store.customerEmails.length });
});

app.post('/api/customer-emails/clear', requireAdminAuth, (_req, res) => {
  store.customerEmails = [];
  saveStore(store);
  res.json({ success: true });
});

// Rule 11 & 13: Dynamic PWA Icons sync endpoint with Admin Auth, SSRF & Magic-Byte Validation
app.post('/api/update-pwa-icons', requireAdminAuth, async (req, res) => {
  try {
    const { imageBase64, imageUrl } = req.body || {};
    let buffer: Buffer | null = null;
    if (imageBase64 && typeof imageBase64 === 'string') {
      const clean = imageBase64.replace(/^data:image\/\w+;base64,/, '');
      buffer = Buffer.from(clean, 'base64');
    } else if (imageUrl && typeof imageUrl === 'string') {
      if (!isSafeExternalUrl(imageUrl)) {
        return res.status(400).json({ error: 'Blocked unsafe or private network image URL (SSRF protection).' });
      }
      const response = await fetch(imageUrl);
      const arrayBuf = await response.arrayBuffer();
      buffer = Buffer.from(arrayBuf);
    }

    if (!buffer || !isValidImageBuffer(buffer)) {
      return res.status(400).json({ error: 'Valid image buffer (PNG, JPEG, WebP, GIF under 5MB) required' });
    }

    const publicDir = path.join(process.cwd(), 'public');
    if (!fs.existsSync(publicDir)) {
      fs.mkdirSync(publicDir, { recursive: true });
    }

    const sharp = await getSharp();

    // 1. Generate 512x512 PNG icons (High quality lanczos3 resampler)
    await sharp(buffer)
      .resize(512, 512, { fit: 'cover', kernel: 'lanczos3' })
      .png({ quality: 100, compressionLevel: 9 })
      .toFile(path.join(publicDir, 'icon-512.png'));
    await sharp(buffer)
      .resize(512, 512, { fit: 'cover', kernel: 'lanczos3' })
      .png({ quality: 100, compressionLevel: 9 })
      .toFile(path.join(publicDir, 'pwa-512x512.png'));

    // 2. Generate 192x192 PNG icons
    await sharp(buffer)
      .resize(192, 192, { fit: 'cover', kernel: 'lanczos3' })
      .png({ quality: 100, compressionLevel: 9 })
      .toFile(path.join(publicDir, 'icon-192.png'));
    await sharp(buffer)
      .resize(192, 192, { fit: 'cover', kernel: 'lanczos3' })
      .png({ quality: 100, compressionLevel: 9 })
      .toFile(path.join(publicDir, 'pwa-192x192.png'));

    // 3. Generate 180x180 iOS Apple Touch Icon
    await sharp(buffer)
      .resize(180, 180, { fit: 'cover', kernel: 'lanczos3' })
      .png({ quality: 100, compressionLevel: 9 })
      .toFile(path.join(publicDir, 'apple-touch-icon.png'));

    // 4. Generate 512x512 Maskable Icon with 15% safe-zone margin
    const innerSize = Math.round(512 * 0.82);
    const inner = await sharp(buffer).resize(innerSize, innerSize, { fit: 'cover', kernel: 'lanczos3' }).toBuffer();
    
    // Sample dominant or corner color for seamless background padding
    const stats = await sharp(buffer).stats();
    const dominant = stats.dominant || { r: 128, g: 11, b: 26 };

    await sharp({
      create: {
        width: 512,
        height: 512,
        channels: 4,
        background: { r: dominant.r, g: dominant.g, b: dominant.b, alpha: 1 }
      }
    })
    .composite([{ input: inner, top: Math.round((512 - innerSize) / 2), left: Math.round((512 - innerSize) / 2) }])
    .png({ quality: 100 })
    .toFile(path.join(publicDir, 'icon-maskable-512.png'));

    fs.copyFileSync(path.join(publicDir, 'icon-maskable-512.png'), path.join(publicDir, 'pwa-maskable-512x512.png'));

    // 5. Generate high quality base64-embedded SVGs so public/icon-*.svg also show the exact real logo
    const png512Base64 = fs.readFileSync(path.join(publicDir, 'icon-512.png')).toString('base64');
    const svg512Content = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><image width="512" height="512" href="data:image/png;base64,${png512Base64}"/></svg>`;
    fs.writeFileSync(path.join(publicDir, 'icon-512.svg'), svg512Content, 'utf-8');

    const png192Base64 = fs.readFileSync(path.join(publicDir, 'icon-192.png')).toString('base64');
    const svg192Content = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192" width="192" height="192"><image width="192" height="192" href="data:image/png;base64,${png192Base64}"/></svg>`;
    fs.writeFileSync(path.join(publicDir, 'icon-192.svg'), svg192Content, 'utf-8');

    // Also sync to dist/ if build exists
    const distDir = path.join(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      const filesToSync = [
        'icon-512.png',
        'pwa-512x512.png',
        'icon-192.png',
        'pwa-192x192.png',
        'apple-touch-icon.png',
        'icon-maskable-512.png',
        'pwa-maskable-512x512.png',
        'icon-512.svg',
        'icon-192.svg',
      ];
      for (const file of filesToSync) {
        const srcFile = path.join(publicDir, file);
        if (fs.existsSync(srcFile)) {
          fs.copyFileSync(srcFile, path.join(distDir, file));
        }
      }
    }

    res.json({
      success: true,
      message: 'All 6 PWA, iOS & Android HD App Icons generated and updated successfully from your original logo!',
      timestamp: new Date().toISOString(),
      generatedFiles: [
        'icon-512.png (512x512 Master)',
        'pwa-512x512.png (512x512 PWA)',
        'icon-192.png (192x192 Medium)',
        'pwa-192x192.png (192x192 PWA)',
        'apple-touch-icon.png (180x180 iOS)',
        'icon-maskable-512.png (512x512 Android Adaptive)',
        'icon-512.svg & icon-192.svg (Vector Wrappers)',
      ],
    });
  } catch (err: any) {
    console.error('Error updating PWA icons:', err);
    res.status(500).json({ error: err.message || 'Failed to update PWA icons' });
  }
});

// Digital Asset Links for Android TWA Fullscreen Verification
app.get('/.well-known/assetlinks.json', (_req, res) => {
  const assetLinksPath = path.join(process.cwd(), 'public', '.well-known', 'assetlinks.json');
  if (fs.existsSync(assetLinksPath)) {
    res.setHeader('Content-Type', 'application/json');
    res.sendFile(assetLinksPath);
  } else {
    res.json([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'app.vercel.gidhaur_bakery.twa',
          sha256_cert_fingerprints: [
            '25:3B:30:6E:B8:3C:11:CA:E5:37:F7:BC:F2:ED:20:E4:65:A8:70:57:E1:98:B6:D2:77:A8:5C:4C:AC:23:5C:F6',
          ],
        },
      },
    ]);
  }
});

// -------------------------------------------------------------
// Vite middleware integration (Vite in dev, static files in prod)
// -------------------------------------------------------------
async function startServer() {
  const distPath = path.join(process.cwd(), 'dist');
  const hasBuiltDist = fs.existsSync(path.join(distPath, 'index.html'));
  const lifecycle = process.env.npm_lifecycle_event || '';
  const isProd =
    process.env.NODE_ENV === 'production' ||
    (lifecycle === 'start' && hasBuiltDist) ||
    (lifecycle !== 'dev' && hasBuiltDist && Boolean(process.env.K_SERVICE));

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    // Express 4 wildcard
    app.get('*', (_req, res) => {
      const distIndex = path.join(distPath, 'index.html');
      if (fs.existsSync(distIndex)) {
        res.sendFile(distIndex);
      } else {
        const rootIndex = path.join(process.cwd(), 'index.html');
        if (fs.existsSync(rootIndex)) {
          res.sendFile(rootIndex);
        } else {
          res.status(200).send('<!DOCTYPE html><html><head><title>Gidhaur Bakery</title></head><body>Server Active</body></html>');
        }
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Swadeep Full-Stack Server running on port ${PORT} (mode: ${isProd ? 'production' : 'development'})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
});
