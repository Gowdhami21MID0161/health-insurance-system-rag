// Visibility rules for the inbox (pure). A notification is visible to a user
// if addressed to them, or if it is a customer broadcast and they are a customer.
export function visibilityFilter(user) {
  const mine = { userId: user.id };
  if (user.role !== 'CUSTOMER') return mine;
  return { $or: [mine, { audience: 'ALL_CUSTOMERS' }] };
}

export const isRead = (notification, userId) => (notification.readBy || []).includes(String(userId));

export function toInboxItem(n, userId) {
  const json = typeof n.toJSON === 'function' ? n.toJSON() : n;
  const { readBy, deliveries, sentBy, ...rest } = json;
  return { ...rest, read: isRead(json, userId) };
}
