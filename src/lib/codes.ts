import crypto from 'crypto';

const stamp = () => {
  const d = new Date();
  return `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
};

export const orderNumber = () => `NC${stamp()}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
export const ticketNumber = () => `TK${stamp()}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
