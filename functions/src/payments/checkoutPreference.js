/* eslint-disable max-len */
// Shared construction for existing payment operations and isolated candidate.
function buildCheckoutPreference(operationId, operation, config, now) {
  const back = `${config.publicOrigin}/sesiones?operation=${encodeURIComponent(operationId)}`;
  return {
    items: [{id: operationId, title: "Reserva de sesión", quantity: 1, currency_id: operation.currency, unit_price: operation.amountMinor / 100}],
    external_reference: operationId, metadata: {operation_id: operationId}, notification_url: config.notificationUrl,
    back_urls: {success: back, pending: back, failure: back}, auto_return: "approved", expires: true,
    expiration_date_from: new Date(now).toISOString(), expiration_date_to: operation.expiresAt.toDate().toISOString(),
  };
}
module.exports = {buildCheckoutPreference};
