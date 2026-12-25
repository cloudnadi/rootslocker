import type { NotificationEvent, NotificationTemplate } from '@rootslocker/shared';

/**
 * Default notification copy. Administrators can override any template in Configuration;
 * placeholders use {{name}} syntax and are HTML-free plain text.
 */
export const DEFAULT_TEMPLATES: Record<NotificationEvent, NotificationTemplate> = {
  ACCOUNT_CREATED: { subject: 'Welcome to RootsLocker', body: 'Hi {{name}}, your RootsLocker account is ready.' },
  LOCKER_ACTIVATED: { subject: 'Your India locker {{lockerId}} is active', body: 'Use locker ID {{lockerId}} on every Indian order you send to us.' },
  PACKAGE_EXPECTED: { subject: 'We are expecting your package', body: 'We will look out for "{{item}}" and let you know when it arrives.' },
  PICKUP_ARRANGED: { subject: 'We have arranged a pickup for you', body: 'Our team has arranged a pickup (reference {{pickupRef}}) for {{items}}. It is in your locker as expected, and we will let you know when it reaches our hub.' },
  PACKAGE_RECEIVED: { subject: 'Your package has arrived', body: 'We received "{{item}}". Weight: {{weight}}. Next: add more items or request shipping.' },
  PACKAGE_PHOTOGRAPHED: { subject: 'New photos of your package', body: 'Photos of "{{item}}" are now available in your locker.' },
  PACKAGE_STORED: { subject: 'Package stored in your locker', body: '"{{item}}" is stored safely. Free storage until {{deadline}}.' },
  STORAGE_PERIOD_ENDING_TOMORROW: { subject: 'Free storage ends tomorrow', body: 'Free storage for "{{item}}" ends tomorrow, {{deadline}}. Request shipping now to avoid daily storage fees.' },
  STORAGE_PERIOD_APPROACHING: { subject: 'Free storage ends soon', body: 'Free storage for "{{item}}" ends on {{deadline}}. Request shipping to avoid storage fees.' },
  CUSTOMER_ACTION_REQUIRED: { subject: 'We need your input', body: '{{message}}' },
  CREDIT_EARNED: { subject: '{{amount}} RootsLocker Credit added', body: '{{amount}} RootsLocker Credit is now in your wallet ({{reason}}). Use it on your next order before {{expires}}.' },
  CREDIT_EXPIRING: { subject: 'Your RootsLocker Credit expires soon', body: '{{amount}} of your RootsLocker Credit expires on {{expires}}. Use it on an order before then.' },
  QUOTATION_READY: { subject: 'Your quotation {{quotationNumber}} is ready', body: 'Total: {{total}}. Please review and approve, or request changes.' },
  QUOTATION_APPROVED_BY_STAFF: { subject: 'We approved quotation {{quotationNumber}} for you', body: 'As you agreed with our team, we have approved quotation {{quotationNumber}} for you. Total: {{total}}. {{next}} If you did not ask for this, please contact us.' },
  PAYMENT_SUCCESSFUL: { subject: 'Payment received', body: 'We received your payment of {{amount}} for order {{orderNumber}}. Thank you!' },
  CONSOLIDATION_COMPLETED: { subject: 'Your items are packed', body: 'Shipment {{shipmentNumber}} has been consolidated and packed.' },
  SHIPMENT_CREATED: { subject: 'Shipping request received', body: 'We received shipping request {{shipmentNumber}}. We will prepare a quotation.' },
  SHIPMENT_DISPATCHED: { subject: 'Your shipment is on its way', body: 'Shipment {{shipmentNumber}} was handed to {{carrier}}. Tracking: {{trackingNumber}}.' },
  CUSTOMS_UPDATE: { subject: 'Customs update for {{shipmentNumber}}', body: '{{message}}' },
  SHIPMENT_DELIVERED: { subject: 'Delivered!', body: 'Shipment {{shipmentNumber}} has been delivered. Enjoy!' },
  GIFT_ORDER_RECEIVED: { subject: 'Gift order {{giftOrderNumber}} received', body: 'We have received your gift order for {{recipient}}. We will keep you updated at every step.' },
  GIFT_DISPATCHED: { subject: 'Your gift for {{recipient}} is on its way', body: 'Gift order {{giftOrderNumber}} has been dispatched. Tracking: {{trackingNumber}}.' },
  GIFT_DELIVERED: { subject: 'Your gift has been delivered', body: 'Gift order {{giftOrderNumber}} was delivered to {{recipient}}.' },
  SHOPPING_REQUEST_REGISTERED: { subject: 'We registered your shopping request {{requestNumber}}', body: 'Hi {{name}}, as you asked, our team has registered shopping request {{requestNumber}} for you ({{itemCount}}). You can follow it in your account.' },
  SHOPPING_REQUEST_RECEIVED: { subject: 'We received your shopping request {{requestNumber}}', body: 'Hi {{name}}, thank you for your shopping request {{requestNumber}} ({{itemCount}}). Our team will check the items and prices and send you a quotation. You can follow it in your account.' },
  NEW_YEAR_OFFER: { subject: 'Happy New Year from RootsLocker', body: 'Hi {{name}}, create a shopping request by {{ends}} and get {{shopping}}, plus {{handling}} when it ships.' },
  WELCOME_OFFER: { subject: 'A welcome gift for your first order', body: 'Hi {{name}}, use code {{code}} for {{offer}} on your first order. It works until {{expires}}.' },
  ID_VERIFIED: { subject: 'Your profile is verified', body: 'Hi {{name}}, we checked your {{document}} and your RootsLocker profile is now verified. We have deleted the copy you uploaded.' },
  ID_REJECTED: { subject: 'We could not verify your ID', body: 'Hi {{name}}, we could not verify your {{document}}: {{reason}} The file has been deleted. You can upload a new one in Profile & Addresses.' },
  ID_EXPIRING: { subject: 'Your ID expires soon', body: 'Hi {{name}}, the {{document}} you verified your profile with expires on {{expires}}. Upload your renewed document in Profile & Addresses to stay verified.' },
  ID_EXPIRED: { subject: 'Your ID has expired', body: 'Hi {{name}}, the {{document}} you verified your profile with expired on {{expires}}, so your profile is no longer verified. Please upload a current document in Profile & Addresses.' },
  SUPPORT_REPLY: { subject: 'Reply to your ticket {{ticketNumber}}', body: 'Our team replied to "{{subject}}". Sign in to read it.' },
};

export function render(template: string, vars: Record<string, string | number | undefined>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars[k] ?? ''));
}
